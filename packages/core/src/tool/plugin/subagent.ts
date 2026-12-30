export * as SubagentTool from "./subagent.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { Effect, Exit, Option, Predicate, Schema, Scope } from "effect"
import { Agent } from "../../agent.js"
import { BackgroundSubagents } from "../../background-subagents.js"
import { Bus } from "../../bus.js"
import { Config } from "../../config.js"
import { Database } from "../../database/database.js"
import { SubagentAdmission } from "../../subagent-admission.js"
import { SubagentChild } from "../../subagent-child.js"
import { SubagentLimits } from "../../subagent-limits.js"
import { Job } from "../../job.js"
import { Model } from "../../model.js"
import { Permission } from "../../permission.js"
import { Session } from "../../session.js"
import { SessionSchema } from "../../session/schema.js"
import { SubagentDepth } from "../../session/subagent-depth.js"
import { SubagentJob } from "../../session/subagent-job.js"
import { Flag } from "../../flag.js"
import { PromptDefaults } from "../../session/prompt-defaults.js"
import { PromptOverrides } from "../../session/prompt-overrides.js"
import { waitOffered } from "../wait-guidance.js"

export const name = "subagent"

export const backgroundResult = (sessionID: SessionSchema.ID, wait: boolean, join = false) => ({
  sessionID,
  status: "running" as const,
  output: [
    join
      ? `Субагент работает в фоне (sessionID: ${sessionID}). Вы получите сообщение <background-result kind="subagent">, когда он станет простаивать.`
      : `Субагент работает в фоне (sessionID: ${sessionID}). Вы получите сообщение <background-result kind="subagent">, когда он станет простаивать, и ещё раз после каждого следующего раунда работы.`,
    "НЕ спите, не опрашивайте, не проверяйте его прогресс заранее и не дублируйте работу этого субагента.",
    wait
      ? "Продолжайте другие задачи или вызовите `wait`, когда вам больше нечего делать."
      : "Выполняйте другие непересекающиеся задачи либо кратко сообщите пользователю, что запустили, и завершите ответ.",
    "Чтобы отправить ему уточнения или изменить инструкции, пока он работает, вызовите subagent снова с этим sessionID.",
  ].join("\n"),
})

export const completedResult = (sessionID: SessionSchema.ID, output: string) => ({
  sessionID,
  status: "completed" as const,
  output,
})

export const Input = Schema.Struct({
  agent: Schema.String.annotate({
    description:
      "Тип специализированного агента для этой задачи. Если пользователь просит субагента по имени, которого нет среди доступных, он скорее всего имеет в виду модель: выберите подходящего агента и передайте имя через параметр model.",
  }),
  description: Schema.String.annotate({ description: "Короткая подпись задачи из 3–5 слов, показываемая пользователю" }),
  prompt: Schema.String.annotate({ description: "Задача для субагента" }),
  model: Schema.optionalKey(Schema.String).annotate({
    description:
      'НИКОГДА не задавайте это, если пользователь явно не просит конкретную модель или вариант. Это должна быть чат-модель; модели изображений и принятия решений не могут запускать субагентов. Значение записывается как "providerID/modelID" или "providerID/modelID#variant", чтобы включить вариант. Не угадывайте ID: найдите модель инструментом models, отфильтровав сначала по своему провайдеру.',
  }),
  background: Schema.optionalKey(Schema.Boolean).annotate({
    description:
      'Запустить субагента в фоне. Опустите или установите false, чтобы в этом вызове дождаться итогового ответа дочернего агента. Устанавливайте true только когда фоновые субагенты разрешены для этой сессии через experimental.background_subagents, переопределение сессии или окружение; сессия с запретом отклоняет true до запуска дочернего агента. Фоновый вызов возвращается сразу и сообщает о завершении сообщением <background-result kind="subagent">.',
  }),
  sessionID: Schema.optionalKey(SessionSchema.ID).annotate({
    description: "Отправить уточнение существующему субагенту, работающему или завершённому. Опустите, чтобы начать нового.",
  }),
})

export const Output = Schema.Struct({
  sessionID: SessionSchema.ID,
  status: Schema.Literals(["running", "completed"]),
  output: Schema.String,
})
export const description = (wait: boolean, join = false) =>
  [
    "Запускает агента в дочерней сессии для выполнения указанной задачи.",
    "По умолчанию (background опущен или false) вызов ждёт итоговый ответ дочернего агента и возвращает его напрямую вместе с sessionID. Устанавливайте background: true только когда фоновые субагенты разрешены для этой сессии; такой вызов сразу возвращает sessionID, а при запрете отклоняется до запуска дочернего агента.",
    join
      ? 'Фоновый субагент отправляет сообщение `<background-result kind="subagent">`, когда дочерний агент становится простаивающим.'
      : 'Фоновый субагент отправляет сообщение `<background-result kind="subagent">` каждый раз, когда дочерний агент становится простаивающим, включая после следующих раундов работы.',
    join
      ? "Для фоновой работы продолжайте непересекающиеся задачи либо кратко сообщите пользователю, что запустили, и завершите ответ. Не спите, не опрашивайте и не проверяйте прогресс дочернего агента заранее."
      : wait
        ? "Для фоновой работы продолжайте непересекающиеся задачи или вызовите `wait`, когда вам больше нечего делать. Не спите, не опрашивайте и не проверяйте прогресс дочернего агента заранее."
        : "Для фоновой работы продолжайте непересекающиеся задачи либо кратко сообщите пользователю, что запустили, и завершите ответ. Не спите, не опрашивайте и не проверяйте прогресс дочернего агента заранее.",
    "Новые дочерние сессии начинаются с чистого контекста, поэтому передавайте весь относящийся контекст и инструкции, если не передаёте sessionID.",
    "Передайте полученный sessionID, чтобы продолжить разговор именно этого дочернего агента. Уточнение работающему дочернему агенту присоединяется к текущему запуску.",
    "Когда лимит параллельных субагентов родителя исчерпан, вызов завершается ошибкой или ждёт свободного слота перед запуском дочернего агента.",
  ].join("\n")

export const Plugin = {
  id: "opencode.tool.subagent",
  effect: Effect.fn("SubagentTool.Plugin")(function* (ctx: Context) {
    const sessions = yield* Session.Service
    const db = (yield* Database.Service).db
    const jobs = yield* Job.Service
    const agents = yield* Agent.Service
    const config = yield* Config.Service
    const bus = yield* Bus.Service
    const flags = yield* Flag.Service
    const permission = yield* Permission.Service
    const models = yield* Model.Service
    const subagents = yield* SubagentJob.Service

    const resolveModel = (input: string) => resolveModelRef(models, input)

    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          options: { codemode: false },
          description: description(waitOffered(flags), flags.current().subagent_join.enabled),
          input: Input,
          output: Output,
          execute: (input, context) => {
            // A foreground sync call owns its child until the call returns. Track it so a caller
            // fiber interrupt (a failed sibling tool or a stop during launch) cancels the same job
            // instead of leaving the child running without its waiter; closing the owning scope is
            // shutdown teardown and keeps the child claim for native recovery.
            let foregroundChildID: SessionSchema.ID | undefined
            return Effect.gen(function* () {
              const requestedBackground = input.background === true
              const joinFlag = flags.current().subagent_join.enabled
              const failCancelled = () => Effect.fail(new ToolFailure({ message: "Subagent cancelled" }))
              // A user's stop is cooperative while the call is still preparing: fail before any child,
              // prompt or job side effect instead of letting the step interrupt the fiber mid-launch.
              const abortable = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E | ToolFailure> =>
                context.cancel === undefined
                  ? effect
                  : Effect.raceFirst(effect, context.cancel.pipe(Effect.andThen(failCancelled())))
              const parent = yield* abortable(
                sessions
                  .get(context.sessionID)
                  .pipe(
                    Effect.mapError(
                      (error) => new ToolFailure({ message: `Parent session not found: ${context.sessionID}`, error }),
                    ),
                  ),
              )
              const entries = yield* abortable(config.entries())
              const limits = SubagentLimits.resolve(entries)
              if (limits.concurrency === 0)
                return yield* new ToolFailure({ message: "Subagent concurrency limit reached (0)." })
              const policy = BackgroundSubagents.resolve({
                metadata: parent.metadata,
                entries,
                env: process.env,
              })
              if (requestedBackground && !policy.enabled)
                return yield* new ToolFailure({ message: BackgroundSubagents.disabledMessage(parent.metadata) })
              const limit = yield* abortable(
                SubagentDepth.reached(parent, sessions, config).pipe(
                  Effect.mapError(
                    (error) => new ToolFailure({ message: `Parent session not found: ${error.sessionID}`, error }),
                  ),
                ),
              )
              if (limit !== undefined)
                return yield* new ToolFailure({
                  message: `Subagent depth limit reached (${limit}). Increase "experimental.subagent_depth" to allow nested subagents.`,
                })
              const agent = yield* abortable(agents.resolve(input.agent))
              if (agent === undefined) return yield* new ToolFailure({ message: `Unknown agent: ${input.agent}` })
              if (agent.mode === "primary")
                return yield* new ToolFailure({ message: `Agent ${input.agent} cannot run as a subagent` })
              yield* abortable(
                permission
                  .assert({
                    action: name,
                    resources: [agent.id],
                    save: [agent.id],
                    ...Permission.invocation(context),
                  })
                  .pipe(Effect.mapError((error) => new ToolFailure({ message: `Subagent denied: ${agent.id}`, error }))),
              )

              const existing =
                input.sessionID === undefined
                  ? undefined
                  : yield* abortable(
                      sessions.get(input.sessionID).pipe(
                        Effect.mapError(
                          (error) =>
                            new ToolFailure({ message: `Subagent session not found: ${input.sessionID}`, error }),
                        ),
                      ),
                    )
              if (existing !== undefined && existing.parentID !== context.sessionID)
                return yield* new ToolFailure({
                  message: `Session ${existing.id} is not a child of the current session`,
                })
              const override =
                input.model === undefined ? undefined : yield* abortable(resolveModel(input.model))
              // Continuing with a different agent switches the child, mirroring create semantics
              // where an explicit model wins over the agent's configured model, which wins over the inherited one.
              if (existing !== undefined) {
                const switched = existing.agent !== agent.id
                const model = override ?? (switched ? agent.model : undefined)
                yield* abortable(
                  Effect.all([
                    switched ? sessions.switchAgent({ sessionID: existing.id, agent: agent.id }) : Effect.void,
                    model === undefined ? Effect.void : sessions.switchModel({ sessionID: existing.id, model }),
                  ]).pipe(
                    Effect.mapError(
                      (error) => new ToolFailure({ message: `Failed to switch subagent session: ${existing.id}`, error }),
                    ),
                  ),
                )
              }
              // A cancellation already pending before launch must not create a child or prompt.
              if (context.cancel !== undefined)
                yield* Effect.raceFirst(
                  context.cancel.pipe(Effect.as("cancelled" as const)),
                  Effect.yieldNow.pipe(Effect.as("active" as const)),
                ).pipe(
                  Effect.flatMap((state) =>
                    state === "cancelled"
                      ? failCancelled()
                      : Effect.succeed(undefined as void),
                  ),
                )

              // A subagent is an independent conversation; don't implicitly inherit persistent reasoning.
              const inherited =
                parent.model?.providerID === "openai" && parent.model.variant === "persistent"
                  ? Model.Ref.make({ id: parent.model.id, providerID: parent.model.providerID })
                  : parent.model
              const model = override ?? agent.model ?? inherited
              const childID = existing?.id ?? SessionSchema.ID.create()
              // Admission happens before the child exists. A follow-up to a running child reuses its slot.
              const lease = yield* jobs
                .admitSubagent({
                  parentID: parent.id,
                  childID,
                  limits: SubagentAdmission.limits(config),
                  pending: SubagentAdmission.pendingCancel(context.cancel),
                  cancel: SubagentAdmission.cancelSignal(context.cancel, bus, parent.id),
                  closed: SubagentAdmission.parentClosed(sessions, parent.id),
                  refresh: SubagentAdmission.refresh(config, bus),
                })
                .pipe(
                  Effect.mapError(
                    (error) =>
                      new ToolFailure({
                        message: error.reason === "cancelled" ? "Subagent cancelled" : error.message,
                      }),
                  ),
                )

              // Creation, admission and Job.start form one uninterruptible step: once a child exists
              // its prompt and job must exist too, so a shutdown or stop never leaves an orphan child.
              // A pending foreground interrupt is delivered after this step: while the call's scope
              // stays open an explicit stop cancels the job through the call-level cleanup, and when
              // the owning scope closes for shutdown the job keeps its child claim for native recovery.
              // A background job keeps its durable lifecycle.
              let handedOff = false
              const launched = yield* Effect.uninterruptible(
                Effect.gen(function* () {
                  const child =
                    existing ??
                    (yield* sessions
                      .create({
                        id: childID,
                        parentID: context.sessionID,
                        title: input.description,
                        agent: agent.id,
                        model,
                        metadata: parent.metadata,
                        admitted: true,
                      })
                      .pipe(
                        Effect.mapError(
                          (error) =>
                            new ToolFailure({
                              message:
                                error._tag === "Session.FolderNotFoundError"
                                  ? error.message
                                  : `Parent session not found: ${context.sessionID}`,
                              error,
                            }),
                        ),
                      ))
                  // A follow-up to a linked child admits it into the parent's pool too; mark it durably so a restart
                  // counts it the same as a child the subagent tool created.
                  if (existing !== undefined && SubagentChild.sessionMarker(existing)?.admitted !== true) {
                    const marker = { childID: existing.id, parentID: context.sessionID, admitted: true }
                    yield* SubagentChild.writeMarker(db, existing.id, marker)
                    SubagentChild.attachMarker(existing, marker)
                  }
                  // A child that is not draining yet must be admitted without waking: the job's resume
                  // owns the start, so the period cannot run before its boundary is registered.
                  const running =
                    existing !== undefined &&
                    ((yield* sessions.active).has(existing.id) ||
                      (yield* jobs.get(existing.id))?.status === "running")
                  yield* context.progress({ sessionID: child.id, status: "running" })
                  yield* sessions
                    .prompt({
                      sessionID: child.id,
                      text:
                        existing === undefined
                          ? [
                              PromptOverrides.effectiveText(
                                "subagent.child.framing",
                                PromptDefaults.SUBAGENT_CHILD_FRAMING,
                              ),
                              input.prompt,
                            ].join("\n")
                          : input.prompt,
                      ...(running ? {} : { resume: false }),
                    })
                    .pipe(
                      Effect.mapError(
                        (error) => new ToolFailure({ message: `Failed to prompt subagent: ${child.id}`, error }),
                      ),
                    )
                  const recovery = {
                    kind: "subagent" as const,
                    parentSessionID: context.sessionID,
                    childSessionID: child.id,
                    agent: agent.name,
                    description: input.description,
                  }
                  const started = yield* subagents.start(recovery, {
                    background: requestedBackground,
                    join: joinFlag,
                  })
                  handedOff = true
                  if (!requestedBackground) foregroundChildID = child.id
                  return { child, recovery, started }
                }).pipe(
                  Effect.onExit((exit) =>
                    Exit.isFailure(exit) && !handedOff ? lease.release.pipe(Effect.ignoreCause) : Effect.void,
                  ),
                ),
              )

              if (requestedBackground) {
                let backgrounded = launched.started
                // Continuing a foreground child with background=true promotes that same job instead of
                // starting a second one. If its terminal result was already claimed inline, the job is
                // finishing synchronously and the wait below returns that single result.
                if (backgrounded.notificationID === undefined) {
                  const promoted = yield* jobs.background(launched.child.id)
                  if (promoted?.notificationID !== undefined) backgrounded = promoted
                }
                if (backgrounded.notificationID !== undefined)
                  return backgroundResult(launched.child.id, waitOffered(flags), joinFlag)
              }

              // Foreground is the default: wait until the same job finishes or is promoted to background.
              const waiting = jobs.block({ id: launched.child.id, sessionID: context.sessionID })
              const outcome = yield* (context.cancel === undefined
                ? waiting.pipe(Effect.map((result) => ({ type: "blocked" as const, result })))
                : Effect.raceFirst(
                    waiting.pipe(Effect.map((result) => ({ type: "blocked" as const, result }))),
                    context.cancel.pipe(
                      Effect.andThen(jobs.cancel(launched.child.id).pipe(Effect.ignore)),
                      Effect.as({ type: "cancelled" as const }),
                    ),
                  ))
              if (outcome.type === "cancelled") return yield* failCancelled()
              const blocked = outcome.result
              if (blocked === undefined)
                return yield* new ToolFailure({ message: `Subagent job not found (sessionID: ${launched.child.id})` })
              if (blocked.type === "backgrounded")
                return backgroundResult(launched.child.id, waitOffered(flags), joinFlag)
              const info = blocked.info
              if (info.status === "error")
                return yield* new ToolFailure({
                  message: `Subagent failed (sessionID: ${launched.child.id}): ${info.error ?? "Subagent failed"}`,
                })
              if (info.status === "cancelled") return yield* failCancelled()
              if (info.status !== "completed")
                return yield* new ToolFailure({
                  message: `Subagent finished with unexpected status (${info.status}) (sessionID: ${launched.child.id})`,
                })
              return completedResult(launched.child.id, info.output ?? "")
            }).pipe(
              Effect.onInterrupt(() =>
                Effect.suspend(() => {
                  if (foregroundChildID === undefined) return Effect.void
                  const childID = foregroundChildID
                  return Effect.gen(function* () {
                    // Closing the call's own scope or the execution layer's scope is shutdown teardown,
                    // not a caller cancellation: keep the job and child claim for native recovery.
                    const scope = yield* Effect.serviceOption(Scope.Scope)
                    if (Option.isSome(scope) && scope.value.state._tag === "Closed") return
                    if (subagents.isShuttingDown !== undefined && (yield* subagents.isShuttingDown)) return
                    yield* jobs.cancelForegroundSubagent(childID)
                  }).pipe(Effect.ignoreCause)
                }),
              ),
              Effect.map((output) => ({
                output,
                content: output.output,
                metadata: { sessionID: output.sessionID, status: output.status },
              })),
            )
          },
        }),
      )
      .pipe(Effect.orDie)

    yield* ctx.tool.hook("execute.before", (event) =>
      Effect.sync(() => {
        if (event.tool !== name || !Predicate.isObject(event.input)) return
        if (event.input.model !== "" && event.input.sessionID !== "") return
        const input = { ...event.input }
        if (input.model === "") delete input.model
        if (input.sessionID === "") delete input.sessionID
        event.input = input
      }),
    )

    const hook = (event: SessionHooks["context"]) =>
      Effect.gen(function* () {
        const tool = event.tools[name]
        if (!tool) return
        const selected = yield* agents.resolve(event.agent)
        if (!selected) return
        const available = (yield* agents.list())
          .filter(
            (agent) =>
              agent.mode !== "primary" &&
              !agent.hidden &&
              Permission.evaluate(name, agent.id, selected.permissions).effect !== "deny",
          )
          .toSorted((a, b) => a.id.localeCompare(b.id))
        if (available.length === 0) return
        tool.description = [
          tool.description,
          "",
          "Доступные субагенты:",
          ...available.map((agent) => {
            const description = PromptOverrides.agentDescription(String(agent.id), agent.description)
            return `- ${agent.id}: ${description ?? "Этого субагента следует вызывать только по явному запросу."}`
          }),
        ].join("\n")
      })
    yield* ctx.session.hook("context", hook)
    yield* ctx.session.hook("compaction", hook)
    yield* ctx.session.hook("generate", hook)
  }),
}

/** A model a caller named as "providerID/modelID" or "providerID/modelID#variant", checked to be an available chat model. */
export const resolveModelRef = Effect.fn("SubagentTool.resolveModel")(function* (
  models: Model.Interface,
  input: string,
) {
  return yield* Model.resolveRef(models, input).pipe(
    Effect.mapError((error) => new ToolFailure({ message: error.reason })),
  )
})
