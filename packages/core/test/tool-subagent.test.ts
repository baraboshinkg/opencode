import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Schedule, Schema, Scope, Stream } from "effect"
import { AIError, StreamEvent } from "@opencode/ai/effect"
import { ChatCompletions } from "@opencode/ai/apis"
import { TestLLM } from "@opencode/ai/testing"
import path from "path"
import { Money } from "@opencode/schema/money"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNodePlatform } from "@opencode/core/effect/app-node-platform"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { makeGlobalNode, makeLocationNode } from "@opencode/util/effect/app-node"
import { Database } from "@opencode/core/database/database"
import { Bus } from "@opencode/core/bus"
import { Flag } from "@opencode/core/flag"
import { Config } from "@opencode/core/config"
import { Location } from "@opencode/core/location"
import { Model } from "@opencode/core/model"
import { Provider } from "@opencode/core/provider"
import { AbsolutePath } from "@opencode/core/schema"
import { Agent } from "@opencode/core/agent"
import { Job } from "@opencode/core/job"
import { JobTable } from "@opencode/core/job/sql"
import { KV } from "@opencode/core/kv"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Session } from "@opencode/core/session"
import { SessionEvent } from "@opencode/core/session/event"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionRestart } from "@opencode/core/session/execution/restart"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SessionMessage } from "@opencode/core/session/message"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionStore } from "@opencode/core/session/store"
import { SubagentJob } from "@opencode/core/session/subagent-job"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PluginSupervisor } from "@opencode/core/plugin/supervisor"
import { CodeModeAgents } from "@opencode/core/codemode/agents"
import { Permission } from "@opencode/core/permission"
import { SubagentChild } from "@opencode/core/subagent-child"
import { SubagentTool } from "@opencode/core/tool/plugin/subagent"
import { Tool } from "@opencode/core/tool"
import { tmpdirScoped } from "./fixture/tmpdir"
import { tempGlobalLayer } from "./fixture/global"
import { offlineModels } from "./fixture/models"
import { testEffect } from "./lib/effect"
import { executeTool, registerToolPlugin, toolIdentity } from "./lib/tool"
import { languageModel } from "../../ai/test/lib/model"

const childText = "child final response"
const childModel = Model.Ref.make({ id: Model.ID.make("child"), providerID: Provider.ID.make("test") })
const parentModel = Model.Ref.make({ id: Model.ID.make("parent"), providerID: Provider.ID.make("test") })
const overrideModel = Model.Ref.make({
  id: Model.ID.make("override"),
  providerID: Provider.ID.make("test"),
  variant: Model.VariantID.make("fast"),
})
const tokens = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }

const outputSessionID = (value: unknown) =>
  Schema.decodeUnknownSync(Schema.Struct({ sessionID: Session.ID }))(value).sessionID

const executionNode = makeGlobalNode({
  service: SessionExecution.Service,
  layer: Layer.effect(
    SessionExecution.Service,
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      const store = yield* SessionStore.Service
      const db = (yield* Database.Service).db
      // One completed answer per admitted prompt batch: a continuation adds a user prompt, so it
      // must produce a fresh answer instead of reusing the first turn's.
      const completedInbox = new Map<Session.ID, number>()
      const complete = Effect.fn("SubagentTest.complete")(function* (sessionID: Session.ID) {
        const admitted = (yield* SessionInbox.list(db, sessionID)).filter((item) => item.type === "user").length
        if (completedInbox.get(sessionID) === admitted) return
        if ((yield* store.get(sessionID))?.title?.includes("fail")) {
          yield* new SessionRunnerModel.ModelNotSelectedError({ sessionID })
          return
        }
        completedInbox.set(sessionID, admitted)
        const assistantMessageID = SessionMessage.ID.create()
        yield* bus.publish(SessionEvent.Step.Started, {
          sessionID,
          assistantMessageID,
          agent: Agent.ID.make("reviewer"),
          model: childModel,
          started: 0,
        })
        yield* bus.publish(SessionEvent.Text.Started, {
          sessionID,
          assistantMessageID,
          ordinal: 0,
        })
        yield* bus.publish(SessionEvent.Text.Ended, {
          sessionID,
          assistantMessageID,
          ordinal: 0,
          text: childText,
        })
        yield* bus.publish(SessionEvent.Step.Ended, {
          sessionID,
          assistantMessageID,
          finish: "stop",
          cost: Money.USD.zero,
          tokens,
        })
      })
      return SessionExecution.Service.of({
        active: Effect.succeed(new Set()),
        isActive: () => Effect.succeed(false),
        resume: complete,
        wake: () => Effect.void,
        interrupt: () => Effect.succeed(false),
        awaitIdle: (sessionID) => complete(sessionID).pipe(Effect.exit, Effect.asVoid),
      })
    }),
  ),
  deps: [Bus.node, Database.node, SessionStore.node],
})

const subagentPluginSupervisor = makeLocationNode({
  name: "test/subagent-plugins",
  layer: Layer.effectDiscard(
    Effect.gen(function* () {
      const hooks = yield* PluginHooks.Service
      yield* registerToolPlugin(SubagentTool.Plugin, {}, (name, callback) => hooks.register("tool", name, callback))
    }),
  ),
  deps: [
    Agent.node,
    Bus.node,
    Config.node,
    Database.node,
    Flag.node,
    Model.node,
    Permission.node,
    Session.node,
    Job.node,
    SubagentJob.node,
    Tool.node,
    PluginHooks.node,
  ],
})

const nodes = LayerNode.group([
  Database.node,
  Bus.node,
  Job.node,
  Session.node,
  SessionExecution.node,
  LocationServiceMap.node,
  SessionStore.node,
])
const previousBackgroundSubagents = process.env.OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS
beforeAll(() => {
  process.env.OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS = "true"
})
afterAll(() => {
  if (previousBackgroundSubagents === undefined) delete process.env.OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS
  else process.env.OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS = previousBackgroundSubagents
})

const replacements = [
  SessionExecution.node.replace(executionNode),
  Global.node.replace(tempGlobalLayer),
  offlineModels,
] satisfies LayerNode.Replacements
const productionIt = testEffect(AppNodeBuilder.build(nodes, replacements))
const it = testEffect(
  AppNodeBuilder.build(nodes, [...replacements, PluginSupervisor.node.replace(subagentPluginSupervisor)]),
)
const completionLLM = TestLLM.layer({ fallback: TestLLM.text(childText, "completion") })
// Pauses a foreground SubagentJob start so a test can interrupt the call inside its
// uninterruptible launch window and let the pending stop land after launch.
let foregroundStartPause:
  | { readonly entered: Deferred.Deferred<void>; readonly release: Deferred.Deferred<void> }
  | undefined
const gatedSubagentJob = SubagentJob.node.replace(
  SubagentJob.node.mapLayer((base) =>
    Layer.effect(
      SubagentJob.Service,
      Effect.map(SubagentJob.Service, (subagents) =>
        SubagentJob.Service.of({
          ...subagents,
          start: (recovery, options) => {
            const pause = foregroundStartPause
            if (pause === undefined || options?.background !== false) return subagents.start(recovery, options)
            return Effect.gen(function* () {
              yield* Deferred.succeed(pause.entered, undefined)
              yield* Deferred.await(pause.release)
              return yield* subagents.start(recovery, options)
            })
          },
        }),
      ),
    ).pipe(Layer.provide(base)),
  ),
)
const completionIt = testEffect(
  Layer.merge(
    completionLLM,
    AppNodeBuilder.build(LayerNode.group([nodes, SessionRestart.node, KV.node]), [
      Global.node.replace(tempGlobalLayer),
      offlineModels,
      PluginSupervisor.node.replace(subagentPluginSupervisor),
      LayerNodePlatform.aiClient.replace(completionLLM),
      gatedSubagentJob,
      SessionRunnerModel.node.replace(
        Layer.succeed(SessionRunnerModel.Service, {
          select: (session) => Effect.fail(new SessionRunnerModel.ModelNotSelectedError({ sessionID: session.id })),
          resolve: () =>
            Effect.succeed(
              SessionRunnerModel.resolved(
                languageModel({
                  id: "child",
                  provider: "test",
                  api: ChatCompletions.with({ baseURL: "https://api.openai.com/v1", metadataKey: "openai" }),
                }),
                {
                  capabilities: { tools: true, input: ["text"], output: ["text"] },
                  cost: [],
                  limit: { context: 200_000, output: 32_000 },
                },
              ),
            ),
        }),
      ),
    ]),
  ),
)

const withSubagent = (location: Location.Ref) =>
  Effect.gen(function* () {
    const locations = yield* LocationServiceMap.Service
    yield* Plugin.Service.use((plugins) => plugins.awaitActivation).pipe(Effect.provide(locations.get(location)))
    yield* Provider.Service.use((providers) =>
      providers.transform((editor) => {
        editor.models.update(overrideModel.providerID, overrideModel.id, (model) => {
          model.variants = [{ id: Model.VariantID.make("fast") }]
        })
        editor.models.update(Provider.ID.make("test"), Model.ID.make("plain"), () => {})
        editor.models.update(Provider.ID.make("test"), Model.ID.make("painter"), (model) => {
          model.type = "image"
        })
        editor.models.update(Provider.ID.make("test"), Model.ID.make("classifier"), (model) => {
          model.type = "decision"
        })
      }),
    ).pipe(Effect.provide(locations.get(location)))
    yield* Agent.Service.use((agents) =>
      agents.transform((editor) => {
        // The caller identity used by executeTool; subagent permission asserts against it.
        editor.update(toolIdentity.agent, (agent) => {
          agent.mode = "primary"
          agent.permissions.push({ action: "*", resource: "*", effect: "allow" })
        })
        editor.update(Agent.ID.make("reviewer"), (agent) => {
          agent.mode = "subagent"
          agent.model = childModel
        })
        editor.update(Agent.ID.make("fallback"), (agent) => {
          agent.mode = "subagent"
        })
        editor.update(Agent.ID.make("primary"), (agent) => {
          agent.mode = "primary"
        })
      }),
    ).pipe(Effect.provide(locations.get(location)))
  })

test("subagent_join wordings reflect sync default and background notices", () => {
  const child = Session.ID.make("ses_wording_child")
  const joined = SubagentTool.backgroundResult(child, false, true)
  expect(joined.output).toContain(
    'Субагент работает в фоне (sessionID: ses_wording_child). Вы получите сообщение <background-result kind="subagent">, когда он станет простаивать.',
  )
  expect(joined.output).not.toContain("следующего раунда работы")
  expect(SubagentTool.description(false, true)).toContain(
    "По умолчанию (background опущен или false) вызов ждёт итоговый ответ дочернего агента и возвращает его напрямую вместе с sessionID.",
  )
  expect(SubagentTool.description(false, true)).toContain(
    'Фоновый субагент отправляет сообщение `<background-result kind="subagent">`, когда дочерний агент становится простаивающим.',
  )
  expect(SubagentTool.description(false, true)).not.toContain("каждый раз, когда дочерний агент становится простаивающим")

  const legacy = SubagentTool.backgroundResult(child, false)
  expect(legacy.output).toContain("когда он станет простаивать, и ещё раз после каждого следующего раунда работы.")
  expect(SubagentTool.description(false)).toContain(
    "Фоновый субагент отправляет сообщение `<background-result kind=\"subagent\">` каждый раз, когда дочерний агент становится простаивающим, включая после следующих раундов работы.",
  )
  expect(SubagentTool.completedResult(child, "final answer")).toEqual({
    sessionID: child,
    status: "completed",
    output: "final answer",
  })
})

describe("SubagentTool", () => {
  completionIt.live("admits one durable completion across live delivery and restart replay", () =>
    tmpdirScoped().pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          const sessions = yield* Session.Service
          const parent = yield* sessions.create({
            location: Location.Ref.make({ directory: AbsolutePath.make(dir.path) }),
            model: parentModel,
            title: "Completion recipient",
          })
          yield* withSubagent(parent.location)
          const locations = yield* LocationServiceMap.Service
          const registry = yield* Tool.Service.pipe(Effect.provide(locations.get(parent.location)))
          const jobs = yield* Job.Service
          const bus = yield* Bus.Service
          const admitted = yield* Deferred.make<Job.Background>()
          const notifications: SessionMessage.ID[] = []
          yield* bus.project(SessionEvent.InboxEnqueued, (event) =>
            Effect.gen(function* () {
              if (event.data.sessionID !== parent.id || event.data.item.type !== "synthetic") return
              notifications.push(event.data.inboxID)
              const marker = (yield* jobs.pendingBackground).find((job) => job.notificationID === event.data.inboxID)
              // The marker must survive until admission commits, not merely until delivery starts.
              expect(marker?.status).toBe("completed")
              if (marker) yield* Deferred.succeed(admitted, marker)
            }),
          )

          const result = yield* executeTool(registry, {
            sessionID: parent.id,
            ...toolIdentity,
            call: {
              type: "tool-call",
              id: "call-completion-replay",
              name: SubagentTool.name,
              input: { agent: "reviewer", description: "background review", prompt: "review", background: true },
            },
          })
          const marker = yield* Deferred.await(admitted)
          yield* jobs.pendingBackground.pipe(Effect.repeat({ until: (pending) => pending.length === 0 }))
          yield* sessions.wait(parent.id)
          const messages = (yield* sessions.context(parent.id)).filter((message) => message.type === "synthetic")
          expect(messages).toEqual([
            expect.objectContaining({
              id: marker.notificationID,
              description: "background review",
              text: `<background-result kind="subagent" sessionID="${outputSessionID(result.metadata)}" state="completed" description="background review">\n${childText}\n</background-result>`,
              metadata: {
                source: "subagent",
                childID: outputSessionID(result.metadata),
                agent: "reviewer",
                state: "completed",
              },
            }),
          ])

          // Reproduce a crash after admission but before acknowledgment using the real persisted row.
          const database = yield* Database.Service
          yield* database.db
            .insert(JobTable)
            .values({
              notification_id: marker.notificationID,
              id: marker.id,
              session_id: parent.id,
              child_session_id: outputSessionID(result.metadata),
              kind: marker.recovery.kind,
              title: "background review",
              status: marker.status,
              output: marker.output ?? null,
              error: marker.error ?? null,
              recovery: marker.recovery,
            })
            .run()
          const restart = yield* SessionRestart.Service
          yield* restart.resumeSuspendedSessions
          yield* sessions.wait(parent.id)
          expect(notifications).toEqual([marker.notificationID])
          expect((yield* sessions.context(parent.id)).filter((message) => message.type === "synthetic")).toEqual(
            messages,
          )
          expect(yield* jobs.pendingBackground).toEqual([])
        }),
      ),
    ),
  )

  productionIt.live("registers globally while resolving agents from the caller location", () =>
    tmpdirScoped().pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          const session = yield* Session.Service
          const parent = yield* session.create({ location })
          yield* withSubagent(parent.location)

          const locations = yield* LocationServiceMap.Service
          const registry = yield* Tool.Service.pipe(Effect.provide(locations.get(parent.location)))
          expect((yield* registry.snapshot()).definitions.map((tool) => tool.name)).toContain(SubagentTool.name)
          expect(
            yield* executeTool(registry, {
              sessionID: parent.id,
              ...toolIdentity,
              call: {
                type: "tool-call",
                id: "call-primary",
                name: SubagentTool.name,
                input: { agent: "primary", description: "primary", prompt: "should fail" },
              },
            }),
          ).toEqual({
            status: "error",
            error: { type: "tool.execution", message: "Agent primary cannot run as a subagent" },
          })
        }),
      ),
    ),
  )

  it.live("blocks a new background subagent before creating a child when disabled", () =>
    tmpdirScoped().pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          const sessions = yield* Session.Service
          const parent = yield* sessions.create({ location, model: parentModel })
          yield* sessions.setBackgroundSubagents({ sessionID: parent.id, enabled: false })
          yield* withSubagent(parent.location)
          const locations = yield* LocationServiceMap.Service
          const registry = yield* Tool.Service.pipe(Effect.provide(locations.get(parent.location)))

          expect(
            yield* executeTool(registry, {
              sessionID: parent.id,
              ...toolIdentity,
              call: {
                type: "tool-call",
                id: "call-disabled-subagent",
                name: SubagentTool.name,
                input: { agent: "reviewer", description: "disabled", prompt: "should fail", background: true },
              },
            }),
          ).toEqual({
            status: "error",
            error: {
              type: "tool.execution",
              message: "Background subagents are disabled for this session",
            },
          })
          expect((yield* sessions.list({ parentID: parent.id })).data).toEqual([])
        }),
      ),
    ),
  )

  it.live("runs a sync subagent even when background subagents are disabled", () =>
    tmpdirScoped().pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          const sessions = yield* Session.Service
          const parent = yield* sessions.create({ location, model: parentModel })
          yield* sessions.setBackgroundSubagents({ sessionID: parent.id, enabled: false })
          yield* withSubagent(parent.location)
          const locations = yield* LocationServiceMap.Service
          const registry = yield* Tool.Service.pipe(Effect.provide(locations.get(parent.location)))

          const result = yield* executeTool(registry, {
            sessionID: parent.id,
            ...toolIdentity,
            call: {
              type: "tool-call",
              id: "call-disabled-sync-subagent",
              name: SubagentTool.name,
              input: { agent: "reviewer", description: "sync disabled", prompt: "should still run" },
            },
          })
          expect(result).toMatchObject({
            status: "completed",
            output: { status: "completed", output: childText },
            metadata: { status: "completed" },
          })
          expect((yield* sessions.list({ parentID: parent.id })).data).toHaveLength(1)
          expect(yield* (yield* Job.Service).pendingBackground).toEqual([])
        }),
      ),
    ),
  )

  it.live("refuses subagents beyond the configured depth", () =>
    tmpdirScoped().pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          yield* Effect.promise(() =>
            Bun.write(path.join(dir.path, "opencode.json"), JSON.stringify({ experimental: { subagent_depth: 1 } })),
          )
          const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          const sessions = yield* Session.Service
          const root = yield* sessions.create({ location })
          const parent = yield* sessions.create({ parentID: root.id, title: "parent" })
          expect(SubagentChild.sessionMarker(parent)).toEqual({
            childID: parent.id,
            parentID: root.id,
            admitted: false,
          })
          yield* withSubagent(parent.location)
          const locations = yield* LocationServiceMap.Service
          const registry = yield* Tool.Service.pipe(Effect.provide(locations.get(parent.location)))

          expect(
            yield* executeTool(registry, {
              sessionID: parent.id,
              ...toolIdentity,
              call: {
                type: "tool-call",
                id: "call-nested-subagent",
                name: SubagentTool.name,
                input: { agent: "reviewer", description: "nested", prompt: "should fail" },
              },
            }),
          ).toEqual({
            status: "error",
            error: {
              type: "tool.execution",
              message: expect.stringContaining("Subagent depth limit reached (1)"),
            },
          })
          expect((yield* sessions.list({ parentID: parent.id })).data).toHaveLength(0)
        }),
      ),
    ),
  )

  it.live("uses effective depth 1 when no depth key is configured", () =>
    tmpdirScoped().pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          const sessions = yield* Session.Service
          const root = yield* sessions.create({ location, model: parentModel })
          const parent = yield* sessions.create({ parentID: root.id, title: "parent", model: parentModel })
          yield* withSubagent(parent.location)
          const locations = yield* LocationServiceMap.Service
          const registry = yield* Tool.Service.pipe(Effect.provide(locations.get(parent.location)))
          expect(
            yield* executeTool(registry, {
              sessionID: parent.id,
              ...toolIdentity,
              call: {
                type: "tool-call",
                id: "call-default-depth",
                name: SubagentTool.name,
                input: { agent: "reviewer", description: "nested", prompt: "too deep" },
              },
            }),
          ).toEqual({
            status: "error",
            error: {
              type: "tool.execution",
              message: expect.stringContaining("Subagent depth limit reached (1)"),
            },
          })
          expect((yield* sessions.list({ parentID: parent.id })).data).toHaveLength(0)
          expect(
            yield* executeTool(registry, {
              sessionID: root.id,
              ...toolIdentity,
              call: {
                type: "tool-call",
                id: "call-default-depth-root",
                name: SubagentTool.name,
                input: { agent: "reviewer", description: "allowed", prompt: "allowed at depth 1" },
              },
            }),
          ).toMatchObject({ status: "completed", metadata: { status: "completed" } })
          expect((yield* sessions.list({ parentID: root.id })).data).toHaveLength(2)
        }),
      ),
    ),
  )

  it.live("allows two levels of subagents when configured", () =>
    tmpdirScoped().pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          yield* Effect.promise(() =>
            Bun.write(path.join(dir.path, "opencode.json"), JSON.stringify({ experimental: { subagent_depth: 2 } })),
          )
          const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          const sessions = yield* Session.Service
          const root = yield* sessions.create({ location })
          const parent = yield* sessions.create({ parentID: root.id, title: "parent", model: parentModel })
          const deepest = yield* sessions.create({ parentID: parent.id, title: "deepest", model: parentModel })
          yield* withSubagent(parent.location)
          const locations = yield* LocationServiceMap.Service
          const registry = yield* Tool.Service.pipe(Effect.provide(locations.get(parent.location)))
          const launch = (sessionID: Session.ID) =>
            executeTool(registry, {
              sessionID,
              ...toolIdentity,
              call: {
                type: "tool-call",
                id: `call-nested-subagent-${sessionID}`,
                name: SubagentTool.name,
                input: { agent: "reviewer", description: "nested", prompt: "nested review", background: true },
              },
            })

          const settled = yield* launch(parent.id)
          expect(settled).toMatchObject({
            status: "completed",
            output: { status: "running" },
            metadata: { status: "running" },
            content: [{ type: "text", text: expect.stringContaining("работает в фоне") }],
          })
          expect(settled.metadata).toEqual({
            sessionID: outputSessionID(settled.metadata),
            status: "running",
          })
          expect((yield* sessions.get(outputSessionID(settled.metadata))).parentID).toBe(parent.id)

          expect(yield* launch(deepest.id)).toEqual({
            status: "error",
            error: {
              type: "tool.execution",
              message: expect.stringContaining("Subagent depth limit reached (2)"),
            },
          })
          expect((yield* sessions.list({ parentID: deepest.id })).data).toHaveLength(0)
        }),
      ),
    ),
  )

  productionIt.live("lets a general subagent start one more level of subagents", () =>
    tmpdirScoped().pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          yield* Effect.promise(() =>
            Bun.write(path.join(dir.path, "opencode.json"), JSON.stringify({ experimental: { subagent_depth: 2 } })),
          )
          const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          const sessions = yield* Session.Service
          const agent = Agent.ID.make("general")
          const root = yield* sessions.create({ location, model: parentModel })
          const child = yield* sessions.create({ parentID: root.id, agent, model: parentModel })
          const grandchild = yield* sessions.create({ parentID: child.id, agent, model: parentModel })
          yield* withSubagent(root.location)
          const locations = yield* LocationServiceMap.Service
          const registry = yield* Tool.Service.pipe(Effect.provide(locations.get(root.location)))
          const launch = (sessionID: Session.ID) =>
            executeTool(registry, {
              sessionID,
              ...toolIdentity,
              agent,
              call: {
                type: "tool-call",
                id: `call-general-subagent-${sessionID}`,
                name: SubagentTool.name,
                input: { agent: "general", description: "nested", prompt: "nested work", background: true },
              },
            })

          const settled = yield* launch(child.id)
          expect(settled).toMatchObject({ status: "completed", metadata: { status: "running" } })
          expect((yield* sessions.get(outputSessionID(settled.metadata))).parentID).toBe(child.id)

          expect(yield* launch(grandchild.id)).toEqual({
            status: "error",
            error: {
              type: "tool.execution",
              message: expect.stringContaining("Subagent depth limit reached (2)"),
            },
          })
          expect((yield* sessions.list({ parentID: grandchild.id })).data).toHaveLength(0)
        }),
      ),
    ),
  )

  it.live("starts a child session and returns the running handle", () =>
    tmpdirScoped().pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          const sessions = yield* Session.Service
          const parent = yield* sessions.create({ location, model: parentModel })
          yield* withSubagent(parent.location)
          const locations = yield* LocationServiceMap.Service
          const registry = yield* Tool.Service.pipe(Effect.provide(locations.get(parent.location)))
          const progress: Tool.Metadata[] = []

          const settled = yield* executeTool(registry, {
            sessionID: parent.id,
            ...toolIdentity,
            progress: (update) => Effect.sync(() => progress.push(update)),
            call: {
              type: "tool-call",
              id: "call-subagent",
              name: SubagentTool.name,
              input: {
                agent: "reviewer",
                description: "review",
                prompt: "review this",
                model: "",
                sessionID: "",
                background: true,
              },
            },
          })

          expect(settled).toMatchObject({
            status: "completed",
            output: { status: "running" },
            metadata: { status: "running" },
            content: [{ type: "text", text: expect.stringContaining("работает в фоне") }],
          })
          const child = yield* sessions.get(outputSessionID(settled.metadata))
          expect(settled.output).toMatchObject({ sessionID: child.id, status: "running" })
          expect(settled.output.output).toContain(`sessionID: ${child.id}`)
          expect(settled.metadata).toEqual({ sessionID: child.id, status: "running" })
          expect(progress[0]).toEqual({ sessionID: child.id, status: "running" })
          expect(child).toMatchObject({
            parentID: parent.id,
            location: parent.location,
            agent: "reviewer",
            model: childModel,
          })
          expect((yield* sessions.inbox(child.id)).find((message) => message.type === "user")?.payload.text).toBe(
            "Вы — субагент, запущенный другой сессией.\nreview this",
          )

          const fallback = yield* executeTool(registry, {
            sessionID: parent.id,
            ...toolIdentity,
            call: {
              type: "tool-call",
              id: "call-subagent-fallback",
              name: SubagentTool.name,
              input: { agent: "fallback", description: "fallback", prompt: "fallback", background: true },
            },
          })
          const fallbackChild = yield* sessions.get(outputSessionID(fallback.metadata))
          expect(fallbackChild).toMatchObject({ parentID: parent.id, model: parentModel })
        }),
      ),
    ),
  )

  it.live("continues an existing child session", () =>
    tmpdirScoped().pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          const sessions = yield* Session.Service
          const parent = yield* sessions.create({ location, model: parentModel })
          yield* withSubagent(parent.location)
          const locations = yield* LocationServiceMap.Service
          const registry = yield* Tool.Service.pipe(Effect.provide(locations.get(parent.location)))

          const first = yield* executeTool(registry, {
            sessionID: parent.id,
            ...toolIdentity,
            call: {
              type: "tool-call",
              id: "call-subagent-first",
              name: SubagentTool.name,
              input: { agent: "reviewer", description: "review", prompt: "review this", background: true },
            },
          })
          const childID = outputSessionID(first.metadata)
          const second = yield* executeTool(registry, {
            sessionID: parent.id,
            ...toolIdentity,
            call: {
              type: "tool-call",
              id: "call-subagent-second",
              name: SubagentTool.name,
              input: {
                agent: "reviewer",
                description: "follow up",
                prompt: "continue this",
                sessionID: childID,
                model: "",
                background: true,
              },
            },
          })

          expect(outputSessionID(second.metadata)).toBe(childID)
          expect((yield* sessions.list({ parentID: parent.id })).data).toHaveLength(1)
          expect((yield* sessions.get(childID)).title).toBe("review")
          expect(
            (yield* sessions.inbox(childID)).flatMap((message) =>
              message.type === "user" ? [message.payload.text] : [],
            ),
          ).toEqual(["Вы — субагент, запущенный другой сессией.\nreview this", "continue this"])
          expect(second).toMatchObject({
            status: "completed",
            output: { status: "running" },
            metadata: { sessionID: childID, status: "running" },
          })
        }),
      ),
    ),
  )

  it.live("steers a running child session in the background", () =>
    tmpdirScoped().pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          const sessions = yield* Session.Service
          const parent = yield* sessions.create({ location, model: parentModel })
          const child = yield* sessions.create({
            parentID: parent.id,
            title: "review",
            agent: Agent.ID.make("reviewer"),
            model: childModel,
          })
          yield* withSubagent(parent.location)
          const locations = yield* LocationServiceMap.Service
          const registry = yield* Tool.Service.pipe(Effect.provide(locations.get(parent.location)))
          const jobs = yield* Job.Service
          yield* jobs.start({
            id: child.id,
            type: SubagentTool.name,
            recovery: {
              kind: "subagent",
              parentSessionID: parent.id,
              childSessionID: child.id,
              agent: "reviewer",
              description: "review",
            },
            background: true,
            run: Effect.never,
          })

          const result = yield* executeTool(registry, {
            sessionID: parent.id,
            ...toolIdentity,
            call: {
              type: "tool-call",
              id: "call-running-subagent",
              name: SubagentTool.name,
              input: {
                agent: "reviewer",
                description: "follow up",
                prompt: "continue while running",
                sessionID: child.id,
                background: true,
              },
            },
          })

          expect(result).toMatchObject({
            status: "completed",
            output: { status: "running" },
            metadata: { sessionID: child.id, status: "running" },
          })
          expect((yield* sessions.inbox(child.id)).find((message) => message.type === "user")?.payload.text).toBe(
            "continue while running",
          )
          expect((yield* jobs.get(child.id))?.status).toBe("running")
          yield* jobs.cancel(child.id)
        }),
      ),
    ),
  )

  completionIt.live("follow-ups to a running child return immediately and notify once", () =>
    tmpdirScoped().pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          const sessions = yield* Session.Service
          const parent = yield* sessions.create({ location, model: parentModel })
          yield* withSubagent(parent.location)
          const locations = yield* LocationServiceMap.Service
          const registry = yield* Tool.Service.pipe(Effect.provide(locations.get(parent.location)))
          const jobs = yield* Job.Service
          const bus = yield* Bus.Service
          const llm = yield* TestLLM.Test
          const gate = yield* llm.gate()
          const delivered = yield* bus.subscribe(SessionEvent.InboxDelivered).pipe(
            Stream.filter((event) => event.data.sessionID === parent.id),
            Stream.take(1),
            Stream.runCollect,
            Effect.forkScoped({ startImmediately: true }),
          )
          const call = (id: string, input: { sessionID?: Session.ID }) =>
            executeTool(registry, {
              sessionID: parent.id,
              ...toolIdentity,
              call: {
                type: "tool-call",
                id,
                name: SubagentTool.name,
                input: { agent: "reviewer", description: "review", prompt: id, background: true, ...input },
              },
            }).pipe(Effect.timeout("2 seconds"))

          const launched = yield* call("call-launch", {})
          const childID = outputSessionID(launched.metadata)
          yield* gate.started
          const steered = yield* call("call-steer", { sessionID: childID })
          const followed = yield* call("call-steer-again", { sessionID: childID })
          ;[launched, steered, followed].forEach((result) =>
            expect(result).toMatchObject({ metadata: { sessionID: childID, status: "running" } }),
          )

          yield* gate.release
          yield* Fiber.join(delivered).pipe(Effect.timeout("2 seconds"))
          yield* sessions.wait(parent.id)
          const notices = (yield* sessions.context(parent.id))
            .filter((message) => message.type === "synthetic")
            .filter((message) => message.metadata?.source === "subagent")
          expect(notices).toHaveLength(1)
          expect(notices[0]?.text).toContain(
            `<background-result kind="subagent" sessionID="${childID}" state="completed"`,
          )
          expect(yield* jobs.pendingBackground).toEqual([])
        }),
      ),
    ),
  )

  it.live("rejects unrelated children and switches agents on continuation", () =>
    tmpdirScoped().pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          const sessions = yield* Session.Service
          const parent = yield* sessions.create({ location, model: parentModel })
          const otherParent = yield* sessions.create({ location, model: parentModel })
          const unrelated = yield* sessions.create({
            parentID: otherParent.id,
            title: "other review",
            agent: Agent.ID.make("reviewer"),
          })
          const switched = yield* sessions.create({
            parentID: parent.id,
            title: "fallback review",
            agent: Agent.ID.make("fallback"),
            model: parentModel,
          })
          expect(SubagentChild.sessionMarker(switched)).toEqual({
            childID: switched.id,
            parentID: parent.id,
            admitted: false,
          })
          yield* withSubagent(parent.location)
          const locations = yield* LocationServiceMap.Service
          const registry = yield* Tool.Service.pipe(Effect.provide(locations.get(parent.location)))
          const call = (sessionID: Session.ID, id: string, agent = "reviewer") =>
            executeTool(registry, {
              sessionID: parent.id,
              ...toolIdentity,
              call: {
                type: "tool-call" as const,
                id,
                name: SubagentTool.name,
                input: { agent, description: "follow up", prompt: "continue", sessionID, background: true },
              },
            })

          const missing = Session.ID.create()
          expect(yield* call(missing, "call-missing-child")).toEqual({
            status: "error",
            error: {
              type: "tool.execution",
              message: `Subagent session not found: ${missing}`,
            },
          })
          expect(
            yield* executeTool(registry, {
              sessionID: parent.id,
              ...toolIdentity,
              call: {
                type: "tool-call",
                id: "call-malformed-child-id",
                name: SubagentTool.name,
                input: { agent: "reviewer", description: "follow up", prompt: "continue", sessionID: "placeholder" },
              },
            }),
          ).toMatchObject({
            status: "error",
            error: { message: expect.stringContaining('sessionID: Expected a string starting with "ses"') },
          })
          expect(yield* call(parent.id, "call-parent-id")).toEqual({
            status: "error",
            error: {
              type: "tool.execution",
              message: `Session ${parent.id} is not a child of the current session`,
            },
          })
          expect(yield* call(unrelated.id, "call-unrelated-child")).toEqual({
            status: "error",
            error: {
              type: "tool.execution",
              message: `Session ${unrelated.id} is not a child of the current session`,
            },
          })
          expect(yield* call(switched.id, "call-switched-child")).toMatchObject({
            status: "completed",
            output: { status: "running" },
            metadata: { sessionID: switched.id, status: "running" },
          })
          expect(yield* sessions.get(switched.id)).toMatchObject({
            agent: "reviewer",
            model: childModel,
          })
          // The follow-up admits the linked child into the parent pool with a durable marker.
          expect(SubagentChild.sessionMarker(yield* sessions.get(switched.id))).toEqual({
            childID: switched.id,
            parentID: parent.id,
            admitted: true,
          })
          // Switching to an agent without a configured model keeps the child's current model.
          expect(yield* call(switched.id, "call-modelless-switch", "fallback")).toMatchObject({
            status: "completed",
            output: { status: "running" },
            metadata: { sessionID: switched.id, status: "running" },
          })
          expect(yield* sessions.get(switched.id)).toMatchObject({
            agent: "fallback",
            model: childModel,
          })
        }),
      ),
    ),
  )

  it.live("runs the child on an explicitly requested model", () =>
    tmpdirScoped().pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          const sessions = yield* Session.Service
          const parent = yield* sessions.create({ location, model: parentModel })
          yield* withSubagent(parent.location)
          const locations = yield* LocationServiceMap.Service
          const registry = yield* Tool.Service.pipe(Effect.provide(locations.get(parent.location)))
          const call = (id: string, input: Record<string, unknown>) =>
            executeTool(registry, {
              sessionID: parent.id,
              ...toolIdentity,
              call: {
                type: "tool-call" as const,
                id,
                name: SubagentTool.name,
                input: { agent: "reviewer", description: "review", prompt: "review this", background: true, ...input },
              },
            })

          // The requested model beats the agent's configured model.
          const spawned = yield* call("call-override", { model: "test/override#fast", sessionID: "" })
          expect(spawned).toMatchObject({
            status: "completed",
            output: { status: "running" },
            metadata: { status: "running" },
          })
          const child = yield* sessions.get(outputSessionID(spawned.metadata))
          expect(child).toMatchObject({ agent: "reviewer", model: overrideModel })

          // Continuing with a model switches the existing child even when the agent is unchanged.
          const continued = yield* call("call-override-continue", { sessionID: child.id, model: "test/override" })
          expect(continued).toMatchObject({
            status: "completed",
            output: { status: "running" },
            metadata: { sessionID: child.id, status: "running" },
          })
          expect((yield* sessions.get(child.id)).model).toEqual({
            id: overrideModel.id,
            providerID: overrideModel.providerID,
            variant: Model.VariantID.make("default"),
          })

          const failures = [
            ["not-a-ref", 'Invalid model "not-a-ref". Use "providerID/modelID" or "providerID/modelID#variant".'],
            ["test/missing", 'Model "test/missing" is not available. Use the models tool to see what is available.'],
            ["test/override#slow", 'Variant "slow" is not available for "test/override". Available: fast.'],
            ["test/plain#high", 'Model "test/plain" has no variants. Omit the variant.'],
            [
              "test/painter",
              'Model "test/painter" is an image model; subagents need a chat model. Use the models tool to find one.',
            ],
            [
              "test/classifier",
              'Model "test/classifier" is a decision model; subagents need a chat model. Use the models tool to find one.',
            ],
          ] as const
          for (const [model, message] of failures) {
            expect(yield* call(`call-${model}`, { model })).toEqual({
              status: "error",
              error: { type: "tool.execution", message },
            })
          }
        }),
      ),
    ),
  )

  completionIt.live("notifies once when background work completes", () =>
    tmpdirScoped().pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          const sessions = yield* Session.Service
          const parent = yield* sessions.create({ location })
          yield* withSubagent(parent.location)
          const locations = yield* LocationServiceMap.Service
          const registry = yield* Tool.Service.pipe(Effect.provide(locations.get(parent.location)))
          const jobs = yield* Job.Service
          const bus = yield* Bus.Service
          const admitted = yield* bus.subscribe(SessionEvent.InboxEnqueued).pipe(
            Stream.filter((event) => event.data.sessionID === parent.id && event.data.item.type === "synthetic"),
            Stream.take(1),
            Stream.runCollect,
            Effect.forkScoped({ startImmediately: true }),
          )
          const delivered = yield* bus.subscribe(SessionEvent.InboxDelivered).pipe(
            Stream.filter((event) => event.data.sessionID === parent.id),
            Stream.take(1),
            Stream.runCollect,
            Effect.forkScoped({ startImmediately: true }),
          )

          const settled = yield* executeTool(registry, {
            sessionID: parent.id,
            ...toolIdentity,
            call: {
              type: "tool-call",
              id: "call-background-subagent",
              name: SubagentTool.name,
              input: { agent: "reviewer", description: "background review", prompt: "review", background: true },
            },
          })
          const childID = outputSessionID(settled.metadata)
          expect(settled.metadata).toMatchObject({
            status: "running",
          })
          expect(settled.metadata).toEqual({ sessionID: childID, status: "running" })
          expect(settled.content).toEqual([{ type: "text", text: expect.stringContaining(`sessionID: ${childID}`) }])

          const admission = Array.from(yield* Fiber.join(admitted))[0]
          expect(admission?.data.item.type).toBe("synthetic")
          if (admission?.data.item.type !== "synthetic") return yield* Effect.die("Expected synthetic inbox item")
          expect(admission?.data.item.payload.text).toContain(
            `<background-result kind="subagent" sessionID="${childID}" state="completed"`,
          )
          expect(admission?.data.item.payload).toMatchObject({
            description: "background review",
            metadata: {
              source: "subagent",
              childID,
              agent: "reviewer",
              state: "completed",
            },
          })
          yield* Fiber.join(delivered).pipe(Effect.timeout("2 seconds"))
          yield* sessions.wait(parent.id)
          const synthetic = (yield* sessions.context(parent.id)).filter((message) => message.type === "synthetic")
          expect(synthetic).toHaveLength(1)
          expect(synthetic[0]?.text).toContain(
            `<background-result kind="subagent" sessionID="${childID}" state="completed"`,
          )
          expect(synthetic[0]?.text).toContain(childText)
          expect(yield* jobs.pendingBackground).toEqual([])
        }),
      ),
    ),
  )
})

/** A parent with the subagent tool registered, its child calls, and every synthetic notice it received. */
const reportingFixture = () =>
  Effect.gen(function* () {
    const dir = yield* tmpdirScoped()
    const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
    const sessions = yield* Session.Service
    const parent = yield* sessions.create({ location, model: parentModel })
    yield* withSubagent(parent.location)
    const locations = yield* LocationServiceMap.Service
    const registry = yield* Tool.Service.pipe(Effect.provide(locations.get(parent.location)))
    const call = (id: string, input: Record<string, unknown> = {}) =>
      executeTool(registry, {
        sessionID: parent.id,
        ...toolIdentity,
        call: {
          type: "tool-call" as const,
          id,
          name: SubagentTool.name,
          input: { agent: "reviewer", description: "review", prompt: "review this", background: true, ...input },
        },
      })
    // A notice is either still queued or already delivered to the parent; count both.
    const notices = Effect.gen(function* () {
      const pending = (yield* sessions.inbox(parent.id)).flatMap((item) =>
        item.type === "synthetic" ? [{ text: item.payload.text, metadata: item.payload.metadata }] : [],
      )
      const delivered = (yield* sessions.context(parent.id)).flatMap((message) =>
        message.type === "synthetic" ? [{ text: message.text, metadata: message.metadata }] : [],
      )
      return [...pending, ...delivered]
    })
    return { parent, sessions, call, notices }
  })

describe("SubagentTool reporting", () => {
  completionIt.live("reports only the current busy period when an idle child is continued", () =>
    Effect.gen(function* () {
      const fixture = yield* reportingFixture()
      const llm = yield* TestLLM.Test
      yield* llm.push(TestLLM.text("first answer", "first"))

      const first = yield* fixture.call("call-first")
      const childID = outputSessionID(first.metadata)
      yield* fixture.sessions.wait(childID)
      yield* fixture.sessions.wait(fixture.parent.id)
      const firstReports = (yield* fixture.notices).filter((notice) => notice.metadata?.["source"] === "subagent")
      expect(firstReports).toHaveLength(1)
      expect(firstReports[0]?.text).toContain("first answer")

      const second = yield* fixture.call("call-second", { sessionID: childID })
      expect(second).toMatchObject({
        status: "completed",
        output: { status: "running" },
        metadata: { sessionID: childID, status: "running" },
      })
      yield* fixture.sessions.wait(childID)
      yield* fixture.sessions.wait(fixture.parent.id)

      const reports = (yield* fixture.notices).filter((notice) => notice.metadata?.["source"] === "subagent")
      expect(reports).toHaveLength(2)
      expect(reports[1]?.text).toContain(childText)
      expect(reports[1]?.text).not.toContain("first answer")
    }),
  )

  completionIt.live("reports a child runner failure to the parent", () =>
    Effect.gen(function* () {
      const fixture = yield* reportingFixture()
      const llm = yield* TestLLM.Test
      yield* llm.push(
        TestLLM.failAfter(
          new AIError({ reason: new AIError.InvalidRequest({ message: "provider exploded" }) }),
          StreamEvent.textStart({ id: "failed" }),
        ),
      )

      const settled = yield* fixture.call("call-failing-child", { description: "fail review" })
      const childID = outputSessionID(settled.metadata)
      expect(settled).toMatchObject({
        status: "completed",
        output: { status: "running" },
        metadata: { sessionID: childID, status: "running" },
      })
      yield* fixture.sessions.wait(childID)
      yield* fixture.sessions.wait(fixture.parent.id)

      const reports = (yield* fixture.notices).filter((notice) => notice.metadata?.["source"] === "subagent")
      expect(reports).toHaveLength(1)
      expect(reports[0]?.text).toContain(`<background-result kind="subagent" sessionID="${childID}" state="error"`)
      expect(reports[0]?.text).toContain("provider exploded")
    }),
  )

  completionIt.live("returns a synchronous child failure as the tool error without a completed notice", () =>
    Effect.gen(function* () {
      const fixture = yield* reportingFixture()
      const llm = yield* TestLLM.Test
      yield* llm.push(
        TestLLM.failAfter(
          new AIError({ reason: new AIError.InvalidRequest({ message: "provider exploded" }) }),
          StreamEvent.textStart({ id: "failed" }),
        ),
      )

      const settled = yield* fixture.call("call-sync-failing-child", {
        background: false,
        description: "fail sync review",
      })
      expect(settled).toEqual({
        status: "error",
        error: {
          type: "tool.execution",
          message: expect.stringContaining("provider exploded"),
        },
      })
      expect(settled.output).toBeUndefined()
      const child = (yield* fixture.sessions.list({ parentID: fixture.parent.id })).data[0]
      expect(child).toBeDefined()
      if (child) yield* fixture.sessions.wait(child.id).pipe(Effect.timeout("2 seconds"), Effect.ignore)
      const reports = (yield* fixture.notices).filter((notice) => notice.metadata?.["source"] === "subagent")
      expect(reports).toEqual([])
      expect(yield* (yield* Job.Service).pendingBackground).toEqual([])
      expect(yield* (yield* Job.Service).backgroundJobs).toEqual([])
      expect(yield* (yield* Job.Service).subagentSlots(fixture.parent.id)).toEqual({ active: 0, waiting: 0 })
      expect((yield* fixture.sessions.list({ parentID: fixture.parent.id })).data).toHaveLength(1)
    }),
  )
})

describe("SubagentTool synchronous execution", () => {
  const syncFixture = (config?: Record<string, unknown>) =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      if (config !== undefined)
        yield* Effect.promise(() => Bun.write(path.join(dir.path, "opencode.json"), JSON.stringify(config)))
      const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
      const sessions = yield* Session.Service
      const parent = yield* sessions.create({ location, model: parentModel })
      yield* withSubagent(parent.location)
      const locations = yield* LocationServiceMap.Service
      const registry = yield* Tool.Service.pipe(Effect.provide(locations.get(parent.location)))
      const jobs = yield* Job.Service
      const bus = yield* Bus.Service

      const call = (id: string, input: Record<string, unknown> = {}, options?: { cancel?: Effect.Effect<void> }) =>
        executeTool(registry, {
          sessionID: parent.id,
          ...toolIdentity,
          ...(options?.cancel === undefined ? {} : { cancel: options.cancel }),
          call: {
            type: "tool-call",
            id,
            name: SubagentTool.name,
            input: { agent: "reviewer", description: "review", prompt: "review this", ...input },
          },
        })
      return { sessions, parent, registry, jobs, bus, locations, call }
    })

  for (const background of [undefined, false] as const) {
    completionIt.live(`waits in the call for the final answer with background ${background === undefined ? "omitted" : "false"}`, () =>
      Effect.gen(function* () {
        const f = yield* syncFixture()
        const llm = yield* TestLLM.Test
        yield* llm.push(TestLLM.text("sync final answer", "sync"))
        const result = yield* f.call(
          `call-sync-${background === undefined ? "omitted" : "false"}`,
          background === undefined ? {} : { background },
        )
        const childID = outputSessionID(result.output)
        expect(result).toMatchObject({
          status: "completed",
          output: { sessionID: childID, status: "completed", output: "sync final answer" },
          content: [{ type: "text", text: "sync final answer" }],
          metadata: { sessionID: childID, status: "completed" },
        })
        const children = (yield* f.sessions.list({ parentID: f.parent.id })).data
        expect(children).toHaveLength(1)
        expect(children[0]).toMatchObject({ id: childID, parentID: f.parent.id })
        expect(SubagentChild.sessionMarker(children[0]!)).toEqual({
          childID,
          parentID: f.parent.id,
          admitted: true,
        })
        expect(
          (yield* f.sessions.inbox(f.parent.id)).filter(
            (item) => item.type === "synthetic" && item.payload.metadata?.source === "subagent",
          ),
        ).toEqual([])
        expect(
          (yield* f.sessions.context(f.parent.id)).filter(
            (message) => message.type === "synthetic" && message.metadata?.source === "subagent",
          ),
        ).toEqual([])
        expect(yield* f.jobs.pendingBackground).toEqual([])
        expect(yield* f.jobs.backgroundJobs).toEqual([])
        expect((yield* llm.requests()).filter((request) => request.model.id === "child")).toHaveLength(1)
      }),
    )
  }

  completionIt.live("disables subagent creation with concurrency 0 before creating a child", () =>
    Effect.gen(function* () {
      const f = yield* syncFixture({ experimental: { subagent_concurrency: 0 } })
      const result = yield* f.call("call-sync-zero-disabled")
      expect(result).toEqual({
        status: "error",
        error: { type: "tool.execution", message: "Subagent concurrency limit reached (0)." },
      })
      expect((yield* f.sessions.list({ parentID: f.parent.id })).data).toEqual([])
      expect(yield* f.jobs.subagentSlots(f.parent.id)).toEqual({ active: 0, waiting: 0 })
    }),
  )

  completionIt.live("fails a second concurrent subagent without creating a child and reuses the slot for a follow-up", () =>
    Effect.gen(function* () {
      const f = yield* syncFixture({ experimental: { subagent_concurrency: 1, subagent_over_limit: "fail" } })
      const llm = yield* TestLLM.Test
      const gate = yield* llm.gate()
      yield* llm.push(TestLLM.text("first answer", "first"), TestLLM.text("follow-up answer", "followup"))

      const first = yield* f
        .call("call-limit-first")
        .pipe(Effect.forkChild({ startImmediately: true }))
      yield* gate.started
      expect(yield* f.jobs.subagentSlots(f.parent.id)).toEqual({ active: 1, waiting: 0 })
      const children = (yield* f.sessions.list({ parentID: f.parent.id })).data
      expect(children).toHaveLength(1)
      const childID = children[0]!.id

      const blocked = yield* f.call("call-limit-second", { prompt: "second must not create a child" })
      expect(blocked).toEqual({
        status: "error",
        error: { type: "tool.execution", message: "Subagent concurrency limit reached (1)." },
      })
      expect((yield* f.sessions.list({ parentID: f.parent.id })).data).toHaveLength(1)
      expect(yield* f.jobs.subagentSlots(f.parent.id)).toEqual({ active: 1, waiting: 0 })

      const followUp = yield* f
        .call("call-limit-follow-up", { sessionID: childID, prompt: "continue active child" })
        .pipe(Effect.forkChild({ startImmediately: true }))
      yield* Effect.repeat(
        f.sessions.inbox(childID).pipe(
          Effect.map((items) => items.some((item) => item.type === "user" && item.payload.text === "continue active child")),
        ),
        { until: (found) => found, times: 200, schedule: Schedule.spaced(20) },
      ).pipe(Effect.timeout("2 seconds"))
      expect(yield* f.jobs.subagentSlots(f.parent.id)).toEqual({ active: 1, waiting: 0 })
      expect((yield* f.sessions.list({ parentID: f.parent.id })).data).toHaveLength(1)

      yield* gate.release
      const results = yield* Effect.all([Fiber.join(first), Fiber.join(followUp)]).pipe(Effect.timeout("4 seconds"))
      for (const result of results) {
        expect(result).toMatchObject({
          status: "completed",
          output: { sessionID: childID, status: "completed", output: "follow-up answer" },
          metadata: { sessionID: childID, status: "completed" },
        })
      }
      expect((yield* f.sessions.list({ parentID: f.parent.id })).data).toHaveLength(1)
      expect(yield* f.jobs.subagentSlots(f.parent.id)).toEqual({ active: 0, waiting: 0 })
      expect(yield* f.jobs.pendingBackground).toEqual([])
      expect(yield* f.jobs.backgroundJobs).toEqual([])
    }),
  )

  completionIt.live("queues a second subagent waiting for the slot and cancels it before creating a child", () =>
    Effect.gen(function* () {
      const f = yield* syncFixture({ experimental: { subagent_concurrency: 1, subagent_over_limit: "wait" } })
      const llm = yield* TestLLM.Test
      const gate = yield* llm.gate()
      yield* llm.push(TestLLM.text("first answer", "first"), TestLLM.text("queued answer", "queued"))

      const first = yield* f
        .call("call-wait-first")
        .pipe(Effect.forkChild({ startImmediately: true }))
      yield* gate.started
      expect(yield* f.jobs.subagentSlots(f.parent.id)).toEqual({ active: 1, waiting: 0 })

      const cancel = yield* Deferred.make<void>()
      const cancelled = yield* f
        .call("call-wait-cancel", { prompt: "cancel queued call" }, { cancel: Deferred.await(cancel) })
        .pipe(Effect.forkChild({ startImmediately: true }))
      yield* Effect.repeat(
        f.jobs.subagentSlots(f.parent.id).pipe(
          Effect.map((stats) => stats.active === 1 && stats.waiting === 1),
        ),
        { until: (queued) => queued, times: 200, schedule: Schedule.spaced(10) },
      ).pipe(Effect.timeout("2 seconds"))
      yield* Deferred.succeed(cancel, undefined)
      const cancelledResult = yield* Fiber.join(cancelled).pipe(Effect.timeout("2 seconds"))
      expect(cancelledResult).toEqual({
        status: "error",
        error: { type: "tool.execution", message: "Subagent cancelled" },
      })
      expect((yield* f.sessions.list({ parentID: f.parent.id })).data).toHaveLength(1)
      expect(yield* f.jobs.subagentSlots(f.parent.id)).toEqual({ active: 1, waiting: 0 })

      const queued = yield* f
        .call("call-wait-second", { prompt: "queued child waits" })
        .pipe(Effect.forkChild({ startImmediately: true }))
      yield* Effect.repeat(
        f.jobs.subagentSlots(f.parent.id).pipe(
          Effect.map((stats) => stats.active === 1 && stats.waiting === 1),
        ),
        { until: (waiting) => waiting, times: 200, schedule: Schedule.spaced(10) },
      ).pipe(Effect.timeout("2 seconds"))
      expect((yield* f.sessions.list({ parentID: f.parent.id })).data).toHaveLength(1)

      yield* gate.release
      const firstResult = yield* Fiber.join(first).pipe(Effect.timeout("3 seconds"))
      expect(firstResult).toMatchObject({ status: "completed", output: { status: "completed", output: "first answer" } })
      const queuedResult = yield* Fiber.join(queued).pipe(Effect.timeout("4 seconds"))
      expect(queuedResult).toMatchObject({
        status: "completed",
        output: { status: "completed", output: "queued answer" },
      })
      expect((yield* f.sessions.list({ parentID: f.parent.id })).data).toHaveLength(2)
      expect(yield* f.jobs.subagentSlots(f.parent.id)).toEqual({ active: 0, waiting: 0 })
      expect(yield* f.jobs.pendingBackground).toEqual([])
      expect(yield* f.jobs.backgroundJobs).toEqual([])
    }),
  )

  completionIt.live("cancels a queued subagent when its parent closes before creating a child", () =>
    Effect.gen(function* () {
      const f = yield* syncFixture({ experimental: { subagent_concurrency: 1, subagent_over_limit: "wait" } })
      const llm = yield* TestLLM.Test
      const gate = yield* llm.gate()
      yield* llm.push(TestLLM.text("first answer", "first"))

      const first = yield* f
        .call("call-closed-first")
        .pipe(Effect.forkChild({ startImmediately: true }))
      yield* gate.started
      const queued = yield* f
        .call("call-closed-second", { prompt: "queued under closing parent" })
        .pipe(Effect.forkChild({ startImmediately: true }))
      yield* Effect.repeat(
        f.jobs.subagentSlots(f.parent.id).pipe(
          Effect.map((stats) => stats.active === 1 && stats.waiting === 1),
        ),
        { until: (waiting) => waiting, times: 200, schedule: Schedule.spaced(10) },
      ).pipe(Effect.timeout("2 seconds"))

      const parent = yield* f.sessions.get(f.parent.id)
      yield* f.sessions.setMetadata({
        sessionID: parent.id,
        metadata: CodeModeAgents.closedMetadata(parent.id, parent.metadata),
      })
      const queuedResult = yield* Fiber.join(queued).pipe(Effect.timeout("2 seconds"))
      expect(queuedResult).toEqual({
        status: "error",
        error: { type: "tool.execution", message: "Subagent cancelled" },
      })
      expect((yield* f.sessions.list({ parentID: parent.id })).data).toHaveLength(1)
      expect(yield* f.jobs.subagentSlots(parent.id)).toEqual({ active: 1, waiting: 0 })

      yield* gate.release
      const firstResult = yield* Fiber.join(first).pipe(Effect.timeout("3 seconds"))
      expect(firstResult).toMatchObject({ status: "completed", output: { status: "completed", output: "first answer" } })
      expect(yield* f.jobs.subagentSlots(parent.id)).toEqual({ active: 0, waiting: 0 })
    }),
  )

  completionIt.live("promotes the same foreground job and child and delivers one notice without a duplicate result", () =>
    Effect.gen(function* () {
      const f = yield* syncFixture()
      const llm = yield* TestLLM.Test
      const gate = yield* llm.gate()
      const admitted = yield* f.bus
        .subscribe(SessionEvent.InboxEnqueued)
        .pipe(
          Stream.filter(
            (event) =>
              event.data.sessionID === f.parent.id &&
              event.data.item.type === "synthetic" &&
              event.data.item.payload.metadata?.source === "subagent",
          ),
          Stream.take(1),
          Stream.runCollect,
          Effect.forkScoped({ startImmediately: true }),
        )

      const fiber = yield* f
        .call("call-sync-promote")
        .pipe(Effect.forkChild({ startImmediately: true }))
      yield* gate.started
      const children = (yield* f.sessions.list({ parentID: f.parent.id })).data
      expect(children).toHaveLength(1)
      const childID = children[0]!.id
      expect(yield* f.jobs.get(childID)).toMatchObject({ id: childID, type: "subagent", status: "running" })

      yield* f.sessions.background(f.parent.id)
      const result = yield* Fiber.join(fiber).pipe(Effect.timeout("2 seconds"))
      expect(result).toMatchObject({
        status: "completed",
        output: { sessionID: childID, status: "running" },
        metadata: { sessionID: childID, status: "running" },
      })
      yield* gate.release
      const admission = Array.from(yield* Fiber.join(admitted))[0]
      expect(admission?.data.item.type).toBe("synthetic")

      const notices = yield* f.sessions
        .context(f.parent.id)
        .pipe(
          Effect.map((messages) =>
            messages.flatMap((message) =>
              message.type === "synthetic" && message.metadata?.source === "subagent" ? [message.text] : [],
            ),
          ),
          Effect.repeat({
            until: (messages) => messages.length > 0,
            times: 200,
            schedule: Schedule.spaced(20),
          }),
        )
        .pipe(Effect.timeout("5 seconds"))
      expect(notices).toHaveLength(1)
      expect(notices[0]).toContain("state=\"completed\"")
      expect(notices[0]).toContain(childText)
      expect((yield* f.sessions.list({ parentID: f.parent.id })).data).toHaveLength(1)
      expect(yield* f.jobs.pendingBackground).toEqual([])
      expect(yield* f.jobs.backgroundJobs).toEqual([])
    }),
  )

  completionIt.live("promotes a running foreground child through a background tool call", () =>
    Effect.gen(function* () {
      const f = yield* syncFixture({ experimental: { subagent_concurrency: 1, subagent_over_limit: "fail" } })
      const llm = yield* TestLLM.Test
      const gate = yield* llm.gate()
      const first = yield* f
        .call("call-sync-tool-promote-first")
        .pipe(Effect.forkChild({ startImmediately: true }))
      yield* gate.started
      expect(yield* f.jobs.subagentSlots(f.parent.id)).toEqual({ active: 1, waiting: 0 })
      const childID = (yield* f.sessions.list({ parentID: f.parent.id })).data[0]!.id
      const before = yield* f.jobs.get(childID)
      expect(before).toMatchObject({ id: childID, type: "subagent", status: "running" })
      expect(before?.notificationID).toBeUndefined()

      const second = yield* f.call("call-sync-tool-promote-second", {
        sessionID: childID,
        background: true,
        prompt: "continue from background",
      })
      expect(yield* f.jobs.subagentSlots(f.parent.id)).toEqual({ active: 1, waiting: 0 })
      expect((yield* f.sessions.list({ parentID: f.parent.id })).data).toHaveLength(1)
      expect(second).toMatchObject({
        status: "completed",
        output: { sessionID: childID, status: "running" },
        metadata: { sessionID: childID, status: "running" },
      })
      expect(yield* f.jobs.get(childID)).toMatchObject({
        id: childID,
        type: "subagent",
        status: "running",
      })
      expect((yield* f.jobs.get(childID))?.notificationID).toBeDefined()
      const firstResult = yield* Fiber.join(first).pipe(Effect.timeout("2 seconds"))
      expect(firstResult).toMatchObject({
        status: "completed",
        output: { sessionID: childID, status: "running" },
        metadata: { sessionID: childID, status: "running" },
      })

      yield* gate.release
      const notices = yield* f.sessions
        .context(f.parent.id)
        .pipe(
          Effect.map((messages) =>
            messages.flatMap((message) =>
              message.type === "synthetic" && message.metadata?.source === "subagent"
                ? [message.text]
                : [],
            ),
          ),
          Effect.repeat({
            until: (messages) => messages.length > 0,
            times: 200,
            schedule: Schedule.spaced(20),
          }),
        )
        .pipe(Effect.timeout("5 seconds"))
      expect(notices.length).toBeGreaterThanOrEqual(1)
      expect(notices.at(-1)).toContain('state="completed"')
      expect(notices.at(-1)).toContain(childText)
      expect(yield* f.jobs.pendingBackground).toEqual([])
      expect(yield* f.jobs.backgroundJobs).toEqual([])
      expect((yield* f.sessions.list({ parentID: f.parent.id })).data).toHaveLength(1)
    }),
  )

  completionIt.live("keeps a disabled sync call in the foreground and refuses its promotion", () =>
    Effect.gen(function* () {
      const f = yield* syncFixture()
      yield* f.sessions.setBackgroundSubagents({ sessionID: f.parent.id, enabled: false })
      const llm = yield* TestLLM.Test
      const gate = yield* llm.gate()
      const fiber = yield* f
        .call("call-sync-disabled-promote")
        .pipe(Effect.forkChild({ startImmediately: true }))
      yield* gate.started
      const childID = (yield* f.sessions.list({ parentID: f.parent.id })).data[0]!.id

      yield* f.sessions.background(f.parent.id)
      expect(yield* f.jobs.backgroundJobs).toEqual([])
      expect(
        (yield* f.sessions.inbox(f.parent.id)).filter((item) => item.type === "synthetic"),
      ).toEqual([])
      yield* gate.release
      const result = yield* Fiber.join(fiber).pipe(Effect.timeout("2 seconds"))
      expect(result).toMatchObject({
        status: "completed",
        output: { sessionID: childID, status: "completed", output: childText },
        metadata: { sessionID: childID, status: "completed" },
      })
      expect(
        (yield* f.sessions.context(f.parent.id)).filter(
          (message) => message.type === "synthetic" && message.metadata?.source === "subagent",
        ),
      ).toEqual([])
      expect(yield* f.jobs.pendingBackground).toEqual([])
      expect((yield* f.sessions.list({ parentID: f.parent.id })).data).toHaveLength(1)
    }),
  )

  completionIt.live("shares one foreground job and result across a parallel follow-up", () =>
    Effect.gen(function* () {
      const f = yield* syncFixture()
      const llm = yield* TestLLM.Test
      const gate = yield* llm.gate()
      yield* llm.push(TestLLM.text("first answer", "first"), TestLLM.text("follow-up answer", "followup"))

      const first = yield* f
        .call("call-sync-first")
        .pipe(Effect.forkChild({ startImmediately: true }))
      yield* gate.started
      const children = (yield* f.sessions.list({ parentID: f.parent.id })).data
      expect(children).toHaveLength(1)
      const childID = children[0]!.id
      expect(yield* f.jobs.get(childID)).toMatchObject({ id: childID, type: "subagent", status: "running" })

      const second = yield* f
        .call("call-sync-follow-up", { sessionID: childID, prompt: "continue this" })
        .pipe(Effect.forkChild({ startImmediately: true }))
      yield* Effect.repeat(
        f.sessions.inbox(childID).pipe(
          Effect.map((items) => items.some((item) => item.type === "user" && item.payload.text === "continue this")),
        ),
        { until: (found) => found, times: 200, schedule: Schedule.spaced(20) },
      ).pipe(Effect.timeout("2 seconds"))

      expect(yield* f.jobs.pendingBackground).toEqual([])
      expect((yield* f.sessions.list({ parentID: f.parent.id })).data).toHaveLength(1)
      yield* gate.release
      const results = yield* Effect.all([Fiber.join(first), Fiber.join(second)]).pipe(Effect.timeout("3 seconds"))
      for (const result of results) {
        expect(result).toMatchObject({
          status: "completed",
          output: { sessionID: childID, status: "completed", output: "follow-up answer" },
          metadata: { sessionID: childID, status: "completed" },
        })
      }
      expect(
        (yield* f.sessions.context(childID)).flatMap((message) =>
          message.type === "user" ? [message.text] : [],
        ),
      ).toEqual(["Вы — субагент, запущенный другой сессией.\nreview this", "continue this"])
      expect(
        (yield* f.sessions.context(f.parent.id)).filter(
          (message) => message.type === "synthetic" && message.metadata?.source === "subagent",
        ),
      ).toEqual([])
      expect(yield* f.jobs.pendingBackground).toEqual([])
      expect(yield* f.jobs.backgroundJobs).toEqual([])
      expect((yield* llm.requests()).filter((request) => request.model.id === "child")).toHaveLength(2)
    }),
  )

  completionIt.live("rejects a permission-denied sync subagent before creating a child", () =>
    Effect.gen(function* () {
      const f = yield* syncFixture()
      yield* Agent.Service.use((agents) =>
        agents.transform((editor) => {
          editor.update(toolIdentity.agent, (agent) => {
            agent.permissions.push({ action: SubagentTool.name, resource: "reviewer", effect: "deny" })
          })
        }),
      ).pipe(Effect.provide(f.locations.get(f.parent.location)))

      const result = yield* f.call("call-sync-denied")
      expect(result.status).toBe("error")
      if (result.status === "error") {
        expect((result.error?.message ?? "").toLowerCase()).toContain("subagent")
      }
      expect((yield* f.sessions.list({ parentID: f.parent.id })).data).toEqual([])
      expect(yield* f.jobs.pendingBackground).toEqual([])
      expect(yield* f.jobs.backgroundJobs).toEqual([])
    }),
  )

  completionIt.live("cancels before creating a child when the stop is already pending", () =>
    Effect.gen(function* () {
      const f = yield* syncFixture()
      const cancel = yield* Deferred.make<void>()
      yield* Deferred.succeed(cancel, undefined)
      const result = yield* f.call("call-sync-cancel-before-start", {}, { cancel: Deferred.await(cancel) })
      expect(result).toEqual({
        status: "error",
        error: { type: "tool.execution", message: "Subagent cancelled" },
      })
      expect((yield* f.sessions.list({ parentID: f.parent.id })).data).toEqual([])
      expect(yield* f.jobs.pendingBackground).toEqual([])
    }),
  )

  completionIt.live("waits synchronously for a follow-up to a finished child without a notice", () =>
    Effect.gen(function* () {
      const f = yield* syncFixture()
      const llm = yield* TestLLM.Test
      yield* llm.push(TestLLM.text("first answer", "first"), TestLLM.text("follow-up answer", "followup"))
      const first = yield* f.call("call-sync-finished-first")
      const childID = outputSessionID(first.output)
      expect(first).toMatchObject({
        status: "completed",
        output: { sessionID: childID, status: "completed", output: "first answer" },
      })
      const second = yield* f.call("call-sync-finished-follow-up", {
        sessionID: childID,
        prompt: "continue finished",
      })
      expect(second).toMatchObject({
        status: "completed",
        output: { sessionID: childID, status: "completed", output: "follow-up answer" },
        content: [{ type: "text", text: "follow-up answer" }],
        metadata: { sessionID: childID, status: "completed" },
      })
      expect(
        (yield* f.sessions.context(childID)).flatMap((message) => (message.type === "user" ? [message.text] : [])),
      ).toEqual(["Вы — субагент, запущенный другой сессией.\nreview this", "continue finished"])
      expect(
        (yield* f.sessions.context(f.parent.id)).filter(
          (message) => message.type === "synthetic" && message.metadata?.source === "subagent",
        ),
      ).toEqual([])
      expect(yield* f.jobs.pendingBackground).toEqual([])
      expect(yield* f.jobs.backgroundJobs).toEqual([])
      expect((yield* f.sessions.list({ parentID: f.parent.id })).data).toHaveLength(1)
      expect((yield* llm.requests()).filter((request) => request.model.id === "child")).toHaveLength(2)
    }),
  )

  completionIt.live("cancels the foreground job when a stop interrupts the uninterruptible launch", () =>
    Effect.gen(function* () {
      const f = yield* syncFixture()
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      foregroundStartPause = { entered, release }
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          foregroundStartPause = undefined
        }),
      )
      const fiber = yield* f
        .call("call-sync-launch-interrupt")
        .pipe(Effect.forkChild({ startImmediately: true }))
      yield* Deferred.await(entered).pipe(Effect.timeout("2 seconds"))

      // Interrupting the call in the uninterruptible launch delays the stop until launch exits.
      const interrupting = yield* Fiber.interrupt(fiber).pipe(Effect.forkChild({ startImmediately: true }))
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(interrupting).pipe(Effect.timeout("2 seconds"))
      const exit = yield* Fiber.await(fiber)
      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) expect(Cause.hasInterrupts(exit.cause)).toBe(true)

      const children = (yield* f.sessions.list({ parentID: f.parent.id })).data
      expect(children).toHaveLength(1)
      const childID = children[0]!.id
      expect((yield* f.jobs.get(childID))?.status).toBe("cancelled")
      yield* f.sessions.wait(childID).pipe(Effect.timeout("2 seconds"))
      expect(
        (yield* f.sessions.inbox(f.parent.id)).filter(
          (item) => item.type === "synthetic" && item.payload.metadata?.source === "subagent",
        ),
      ).toEqual([])
      expect(
        (yield* f.sessions.context(f.parent.id)).filter(
          (message) => message.type === "synthetic" && message.metadata?.source === "subagent",
        ),
      ).toEqual([])
      expect(yield* f.jobs.pendingBackground).toEqual([])
      expect(yield* f.jobs.backgroundJobs).toEqual([])
      expect(yield* f.jobs.subagentSlots(f.parent.id)).toEqual({ active: 0, waiting: 0 })
    }),
  )

  completionIt.live("cancels the foreground child and job without notice when the tool fiber is interrupted", () =>
    Effect.gen(function* () {
      const f = yield* syncFixture()
      const llm = yield* TestLLM.Test
      const gate = yield* llm.gate()
      const fiber = yield* f.call("call-sync-fiber-interrupt").pipe(Effect.forkChild({ startImmediately: true }))
      yield* gate.started
      const children = (yield* f.sessions.list({ parentID: f.parent.id })).data
      expect(children).toHaveLength(1)
      const childID = children[0]!.id
      expect(yield* f.jobs.get(childID)).toMatchObject({ id: childID, type: "subagent", status: "running" })

      yield* Fiber.interrupt(fiber).pipe(Effect.timeout("2 seconds"))
      const exit = yield* Fiber.await(fiber)
      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) expect(Cause.hasInterrupts(exit.cause)).toBe(true)
      expect((yield* f.jobs.get(childID))?.status).toBe("cancelled")
      yield* gate.release
      yield* f.sessions.wait(childID).pipe(Effect.timeout("2 seconds"))

      expect(
        (yield* f.sessions.inbox(f.parent.id)).filter(
          (item) => item.type === "synthetic" && item.payload.metadata?.source === "subagent",
        ),
      ).toEqual([])
      expect(
        (yield* f.sessions.context(f.parent.id)).filter(
          (message) => message.type === "synthetic" && message.metadata?.source === "subagent",
        ),
      ).toEqual([])
      expect(yield* f.jobs.pendingBackground).toEqual([])
      expect(yield* f.jobs.backgroundJobs).toEqual([])
      expect((yield* llm.requests()).filter((request) => request.model.id === "child")).toHaveLength(1)
    }),
  )

  completionIt.live("stops the child without orphan or notice when the call is cancelled while waiting", () =>
    Effect.gen(function* () {
      const f = yield* syncFixture()
      const llm = yield* TestLLM.Test
      const gate = yield* llm.gate()
      const cancel = yield* Deferred.make<void>()
      const fiber = yield* f
        .call("call-sync-cancel-wait", {}, { cancel: Deferred.await(cancel) })
        .pipe(Effect.forkChild({ startImmediately: true }))
      yield* gate.started
      const childID = (yield* f.sessions.list({ parentID: f.parent.id })).data[0]!.id

      yield* Deferred.succeed(cancel, undefined)
      const result = yield* Fiber.join(fiber).pipe(Effect.timeout("2 seconds"))
      expect(result).toEqual({
        status: "error",
        error: { type: "tool.execution", message: "Subagent cancelled" },
      })
      yield* gate.release
      yield* f.sessions.wait(childID).pipe(Effect.timeout("2 seconds"), Effect.ignore)
      expect(
        (yield* f.sessions.inbox(f.parent.id)).filter(
          (item) => item.type === "synthetic" && item.payload.metadata?.source === "subagent",
        ),
      ).toEqual([])
      expect(
        (yield* f.sessions.context(f.parent.id)).filter(
          (message) => message.type === "synthetic" && message.metadata?.source === "subagent",
        ),
      ).toEqual([])
      expect(yield* f.jobs.pendingBackground).toEqual([])
      expect(yield* f.jobs.backgroundJobs).toEqual([])
      expect((yield* f.jobs.get(childID))?.status).toBe("cancelled")
      expect((yield* f.sessions.list({ parentID: f.parent.id })).data).toHaveLength(1)
    }),
  )

  completionIt.live("keeps the foreground job and child claim when the owning call scope closes for teardown", () =>
    Effect.gen(function* () {
      const f = yield* syncFixture()
      const llm = yield* TestLLM.Test
      const store = yield* SessionStore.Service
      const gate = yield* llm.gate()
      const toolScope = yield* Scope.make()
      const fiber = yield* f
        .call("call-sync-teardown-scope")
        .pipe(
          Effect.provideService(Scope.Scope, toolScope),
          Effect.forkIn(toolScope, { startImmediately: true }),
        )
      yield* gate.started
      const childID = (yield* f.sessions.list({ parentID: f.parent.id })).data[0]!.id
      expect(yield* f.jobs.get(childID)).toMatchObject({ id: childID, type: "subagent", status: "running" })
      expect(yield* store.listSuspended()).toContain(childID)
      expect(yield* f.jobs.subagentSlots(f.parent.id)).toEqual({ active: 1, waiting: 0 })

      // Closing the scope that owns the call first mirrors SessionExecution closing before the Job registry.
      yield* Scope.close(toolScope, Exit.void).pipe(Effect.timeout("2 seconds"))
      const exit = yield* Fiber.await(fiber)
      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) expect(Cause.hasInterrupts(exit.cause)).toBe(true)

      // Teardown is not a caller cancellation: the same job stays live and the child's durable claim survives.
      expect((yield* f.jobs.get(childID))?.status).toBe("running")
      expect(yield* store.listSuspended()).toContain(childID)
      expect(yield* f.jobs.isCancelled(childID)).toBe(false)
      expect(yield* f.jobs.subagentSlots(f.parent.id)).toEqual({ active: 1, waiting: 0 })

      yield* gate.release
      yield* f.sessions.wait(childID).pipe(Effect.timeout("2 seconds"))
      expect((yield* f.jobs.get(childID))?.status).toBe("completed")
      expect(yield* store.listSuspended()).not.toContain(childID)
      expect(yield* f.jobs.subagentSlots(f.parent.id)).toEqual({ active: 0, waiting: 0 })
      expect(
        (yield* f.sessions.inbox(f.parent.id)).filter(
          (item) => item.type === "synthetic" && item.payload.metadata?.source === "subagent",
        ),
      ).toEqual([])
      expect(yield* f.jobs.pendingBackground).toEqual([])
      expect(yield* f.jobs.backgroundJobs).toEqual([])
      expect((yield* llm.requests()).filter((request) => request.model.id === "child")).toHaveLength(1)
    }),
  )

  completionIt.live("does not cancel a foreground job that was promoted before the call cleanup", () =>
    Effect.gen(function* () {
      const f = yield* syncFixture()
      const llm = yield* TestLLM.Test
      const gate = yield* llm.gate()
      const fiber = yield* f
        .call("call-sync-promoted-cleanup")
        .pipe(Effect.forkChild({ startImmediately: true }))
      yield* gate.started
      const childID = (yield* f.sessions.list({ parentID: f.parent.id })).data[0]!.id

      // A concurrent promotion claims the same foreground job before the call cleanup runs.
      const promoted = yield* f.jobs.background(childID)
      expect(promoted).toMatchObject({ id: childID, status: "running" })
      expect(promoted?.notificationID).toBeDefined()

      yield* f.jobs.cancelForegroundSubagent(childID)
      expect((yield* f.jobs.get(childID))?.status).toBe("running")
      expect(yield* f.jobs.isCancelled(childID)).toBe(false)

      const result = yield* Fiber.join(fiber).pipe(Effect.timeout("2 seconds"))
      expect(result).toMatchObject({
        status: "completed",
        output: { sessionID: childID, status: "running" },
        metadata: { sessionID: childID, status: "running" },
      })
      yield* gate.release
      yield* f.sessions.wait(childID).pipe(Effect.timeout("2 seconds"))
      yield* f.sessions.wait(f.parent.id).pipe(Effect.timeout("2 seconds"))
      const notices = (yield* f.sessions.context(f.parent.id)).flatMap((message) =>
        message.type === "synthetic" && message.metadata?.source === "subagent"
          ? [{ text: message.text, metadata: message.metadata }]
          : [],
      )
      expect(notices).toHaveLength(1)
      expect(notices[0]?.text).toContain("state=\"completed\"")
      expect(notices[0]?.text).toContain(childText)
      expect(notices[0]?.text).not.toContain("state=\"cancelled\"")
      expect(yield* f.jobs.pendingBackground).toEqual([])
    }),
  )

  completionIt.live("rejects a background follow-up when disabled and keeps its sync follow-up in the foreground", () =>
    Effect.gen(function* () {
      const f = yield* syncFixture()
      const llm = yield* TestLLM.Test
      yield* llm.push(TestLLM.text("first answer", "first"), TestLLM.text("disabled follow answer", "follow"))
      const first = yield* f.call("call-disabled-follow-first", { background: false })
      const childID = outputSessionID(first.output)
      expect(first).toMatchObject({
        status: "completed",
        output: { sessionID: childID, status: "completed", output: "first answer" },
      })

      yield* f.sessions.setBackgroundSubagents({ sessionID: f.parent.id, enabled: false })
      const denied = yield* f.call("call-disabled-follow-background", {
        sessionID: childID,
        background: true,
        prompt: "must not run in background",
      })
      expect(denied).toEqual({
        status: "error",
        error: { type: "tool.execution", message: "Background subagents are disabled for this session" },
      })
      expect(
        (yield* f.sessions.context(childID)).flatMap((message) =>
          message.type === "user" ? [message.text] : [],
        ),
      ).toEqual(["Вы — субагент, запущенный другой сессией.\nreview this"])
      expect((yield* llm.requests()).filter((request) => request.model.id === "child")).toHaveLength(1)
      expect(yield* f.jobs.pendingBackground).toEqual([])
      expect(yield* f.jobs.backgroundJobs).toEqual([])

      const sync = yield* f.call("call-disabled-follow-sync", {
        sessionID: childID,
        background: false,
        prompt: "continue in foreground",
      })
      expect(sync).toMatchObject({
        status: "completed",
        output: { sessionID: childID, status: "completed", output: "disabled follow answer" },
        metadata: { sessionID: childID, status: "completed" },
      })
      expect(
        (yield* f.sessions.context(childID)).flatMap((message) =>
          message.type === "user" ? [message.text] : [],
        ),
      ).toEqual(["Вы — субагент, запущенный другой сессией.\nreview this", "continue in foreground"])
      expect(
        (yield* f.sessions.context(f.parent.id)).filter(
          (message) => message.type === "synthetic" && message.metadata?.source === "subagent",
        ),
      ).toEqual([])
      expect((yield* f.sessions.list({ parentID: f.parent.id })).data).toHaveLength(1)
      expect((yield* llm.requests()).filter((request) => request.model.id === "child")).toHaveLength(2)
    }),
  )

  completionIt.live("refuses promotion after a foreground job's result was claimed inline", () =>
    Effect.gen(function* () {
      const f = yield* syncFixture()
      const llm = yield* TestLLM.Test
      const gate = yield* llm.gate()
      const fiber = yield* f.call("call-sync-claim-first").pipe(Effect.forkChild({ startImmediately: true }))
      yield* gate.started
      const childID = (yield* f.sessions.list({ parentID: f.parent.id })).data[0]!.id

      expect(yield* f.jobs.claimForegroundSubagent(childID)).toBe(true)
      expect(yield* f.jobs.background(childID)).toBeUndefined()
      yield* f.sessions.background(f.parent.id)
      expect(yield* f.jobs.pendingBackground).toEqual([])
      expect(yield* f.jobs.backgroundJobs).toEqual([])
      expect(yield* f.jobs.get(childID)).toMatchObject({ id: childID, type: "subagent", status: "running" })
      expect((yield* f.jobs.get(childID))?.notificationID).toBeUndefined()

      yield* gate.release
      const result = yield* Fiber.join(fiber).pipe(Effect.timeout("2 seconds"))
      expect(result).toMatchObject({
        status: "completed",
        output: { sessionID: childID, status: "completed", output: childText },
        metadata: { sessionID: childID, status: "completed" },
      })
      expect(
        (yield* f.sessions.context(f.parent.id)).filter(
          (message) => message.type === "synthetic" && message.metadata?.source === "subagent",
        ),
      ).toEqual([])
      expect(yield* f.jobs.pendingBackground).toEqual([])
      expect(yield* f.jobs.backgroundJobs).toEqual([])
      expect((yield* f.sessions.list({ parentID: f.parent.id })).data).toHaveLength(1)
      expect((yield* llm.requests()).filter((request) => request.model.id === "child")).toHaveLength(1)
    }),
  )
})

describe("SubagentJob cancellation", () => {
  it.live("interrupts the child only for an explicit cancel and preserves shutdown claims", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const scope = yield* Scope.make()
      const cancelStarted = yield* Deferred.make<void>()
      const shutdownStarted = yield* Deferred.make<void>()
      const cancelChild = Session.ID.make("ses_job_cancel_child")
      const shutdownChild = Session.ID.make("ses_job_shutdown_child")
      const interrupts: Session.ID[] = []
      const interrupted = new Set<Session.ID>()
      const claimed = new Set<Session.ID>()
      const execution = SessionExecution.Service.of({
        active: Effect.succeed(new Set<Session.ID>()),
        isActive: () => Effect.succeed(false),
        resume: (sessionID) =>
          Effect.sync(() => claimed.add(sessionID)).pipe(
            Effect.andThen(
              sessionID === cancelChild
                ? Deferred.succeed(cancelStarted, undefined)
                : Deferred.succeed(shutdownStarted, undefined),
            ),
            Effect.andThen(Effect.never),
            Effect.onInterrupt(() => Effect.sync(() => interrupted.add(sessionID))),
          ),
        wake: () => Effect.void,
        interrupt: (sessionID) =>
          Effect.sync(() => {
            interrupts.push(sessionID)
            claimed.delete(sessionID)
            return true
          }),
        awaitIdle: () => Effect.void,
      })
      const jobs = yield* Job.make.pipe(Scope.provide(scope), Effect.provideService(Database.Service, database))
      const context = yield* Layer.buildWithScope(
        SubagentJob.layer.pipe(
          Layer.provide(Layer.succeed(SessionExecution.Service, execution)),
          Layer.provide(Layer.succeed(Job.Service, jobs)),
        ),
        scope,
      )
      const subagents = Context.get(context, SubagentJob.Service)
      const recovery = (parent: string, child: Session.ID) => ({
        kind: "subagent" as const,
        parentSessionID: Session.ID.make(parent),
        childSessionID: child,
        agent: "reviewer",
        description: "review",
      })

      yield* subagents.start(recovery("ses_job_cancel_parent", cancelChild))
      yield* Deferred.await(cancelStarted)
      yield* jobs.cancel(cancelChild)
      expect(interrupted.has(cancelChild)).toBe(true)
      expect(interrupts).toEqual([cancelChild])
      expect(claimed.has(cancelChild)).toBe(false)

      // A server shutdown interrupts the job fiber but must not release the child's claim.
      yield* subagents.start(recovery("ses_job_shutdown_parent", shutdownChild))
      yield* Deferred.await(shutdownStarted)
      yield* Scope.close(scope, Exit.void)
      expect(interrupted.has(shutdownChild)).toBe(true)
      expect(interrupts).toEqual([cancelChild])
      expect(claimed.has(shutdownChild)).toBe(true)
    }),
  )

  completionIt.live("strips the inherited persistent variant for OpenAI subagents while preserving ordinary variants", () =>
    tmpdirScoped().pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          const sessions = yield* Session.Service
          const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          const persistentParent = yield* sessions.create({
            location,
            model: Model.Ref.make({
              providerID: Provider.ID.openai,
              id: Model.ID.make("gpt-6.3-astra"),
              variant: Model.VariantID.make("persistent"),
            }),
            title: "Persistent parent",
          })
          const highParent = yield* sessions.create({
            location,
            model: Model.Ref.make({
              providerID: Provider.ID.openai,
              id: Model.ID.make("gpt-6.3-astra"),
              variant: Model.VariantID.make("high"),
            }),
            title: "High parent",
          })
          yield* withSubagent(location)
          const locations = yield* LocationServiceMap.Service
          const registry = yield* Tool.Service.pipe(Effect.provide(locations.get(location)))
          const snapshot = yield* registry.snapshot()

          const fromPersistent = yield* snapshot.execute({
            sessionID: persistentParent.id,
            agent: Agent.defaultID,
            messageID: SessionMessage.ID.create(),
            call: {
              type: "tool-call",
              id: "call-sub-persistent",
              name: SubagentTool.name,
              input: { agent: "fallback", description: "sub from persistent", prompt: "review", background: true },
            },
          })
          const persistentChild = yield* sessions.get(outputSessionID(fromPersistent.metadata))
          expect(persistentChild.model).toEqual(
            Model.Ref.make({
              providerID: Provider.ID.openai,
              id: Model.ID.make("gpt-6.3-astra"),
              variant: Model.VariantID.make("default"),
            }),
          )

          const fromHigh = yield* snapshot.execute({
            sessionID: highParent.id,
            agent: Agent.defaultID,
            messageID: SessionMessage.ID.create(),
            call: {
              type: "tool-call",
              id: "call-sub-high",
              name: SubagentTool.name,
              input: { agent: "fallback", description: "sub from high", prompt: "review", background: true },
            },
          })
          const highChild = yield* sessions.get(outputSessionID(fromHigh.metadata))
          expect(highChild.model).toEqual(
            Model.Ref.make({
              providerID: Provider.ID.openai,
              id: Model.ID.make("gpt-6.3-astra"),
              variant: Model.VariantID.make("high"),
            }),
          )
        }),
      ),
    ),
  )
})
