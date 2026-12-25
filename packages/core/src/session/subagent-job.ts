export * as SubagentJob from "./subagent-job.js"

import { Context, Effect, Exit, Layer } from "effect"
import { Node } from "@opencode/util/effect/app-node"
import type { LayerNode } from "@opencode/util/effect/layer-node"
import { CodeModeAgents } from "../codemode/agents.js"
import { Job } from "../job.js"
import { Session } from "../session.js"
import { SessionMessage } from "./message.js"
import { SubagentCompletion } from "./subagent-completion.js"
import { SessionExecution } from "./execution.js"
import { SessionStopTree } from "./stop-tree.js"
import type { SessionSchema } from "./schema.js"

type Recovery = Extract<Job.Recovery, { kind: "subagent" }>
type StopTree = (sessionID: SessionSchema.ID) => Effect.Effect<void>

export interface StartOptions {
  /** Background defaults to true; false starts the foreground job a synchronous call waits on. */
  readonly background?: boolean
  /** With subagent_join, wait until the child's joined turn report is complete. */
  readonly join?: boolean
}

export interface Interface {
  readonly start: (recovery: Recovery, options?: StartOptions) => Effect.Effect<Job.Info>
  /** Whether the execution layer's owning scope is closing for shutdown/teardown. */
  readonly isShuttingDown?: Effect.Effect<boolean>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/SubagentJob") {}

const interruptOnCancel =
  (jobs: Job.Interface, execution: SessionExecution.Interface, id: SessionSchema.ID) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    effect.pipe(
      Effect.onInterrupt(() =>
        jobs.isCancelled(id).pipe(Effect.flatMap((cancelled) => (cancelled ? execution.interrupt(id) : Effect.void))),
      ),
    )

// Cancelling an idle held subagent stops its tree and settles the cancelled report (caller cancels only;
// quiet and teardown cancels leave no report). An active run is cancelled through its interruption path.
const cancelHook = (
  jobs: Job.Interface,
  execution: SessionExecution.Interface,
  id: SessionSchema.ID,
  stopTree?: StopTree,
) =>
  Effect.gen(function* () {
    if (yield* execution.isActive(id)) return
    // Only the real coordinator knows held idle subagents; a lightweight test double without the hook
    // leaves active cancellation to the run's interrupt handler.
    if (!execution.cancelIdleSubagent) return
    const info = yield* jobs.get(id)
    const quiet = info?.quiet === true
    const caller = !quiet && (yield* jobs.isCancelled(id))
    const stopping = CodeModeAgents.isStopping(id)
    const stop = stopping
      ? Effect.void
      : stopTree
        ? stopTree(id)
        : jobs.cancelSession(id, { quiet: true }).pipe(Effect.asVoid)
    yield* execution.cancelIdleSubagent(id, stop, { report: caller })
  })

export function start(
  jobs: Job.Interface,
  execution: SessionExecution.Interface,
  recovery: Recovery,
  options?: {
    readonly notificationID?: Job.Background["notificationID"]
    /** Restart recovery continues the child's interrupted turn. */
    readonly continued?: boolean
    readonly stopTree?: StopTree
    /** Defaults to true. A foreground job uses the completed turn as its terminal output. */
    readonly background?: boolean
    /** Reads the exact final reply of the completed turn for a foreground job. */
    readonly result?: Effect.Effect<string, unknown>
  },
) {
  const id = recovery.childSessionID
  const background = options?.background ?? true
  return Effect.gen(function* () {
    // Count an admitted or restored child in its parent's shared pool before its job can run.
    yield* jobs.reserveSubagentSlot(recovery.parentSessionID, id)
    return yield* jobs.start({
      id,
      type: "subagent",
      title: recovery.description,
      metadata: options?.notificationID === undefined ? {} : undefined,
      recovery,
      notificationID: options?.notificationID,
      background,
      run: interruptOnCancel(
        jobs,
        execution,
        id,
      )(
        Effect.gen(function* () {
          yield* execution.resume(id, { continued: options?.continued })
          // Held work keeps the job running across idle turns until its report is acknowledged or it is cancelled.
          yield* jobs.awaitHeld(id)
          if (!background && options?.result) return yield* options.result
          return ""
        }),
      ),
      cancel: cancelHook(jobs, execution, id, options?.stopTree),
    })
  }).pipe(Effect.onExit((exit) => (Exit.isFailure(exit) ? jobs.releaseSubagentSlot(id) : Effect.void)))
}

/** The completed turn's final reply from the messages recorded after the call's boundary. */
function finalReply(messages: ReadonlyArray<SessionMessage.Info>, join: boolean) {
  if (!join) {
    const last = messages.findLast(
      (message): message is SessionMessage.Assistant =>
        message.type === "assistant" && message.time.completed !== undefined && message.error === undefined,
    )
    return SubagentCompletion.text(last)
  }
  const finals: SessionMessage.Assistant[] = []
  let last: SessionMessage.Assistant | undefined
  for (const message of messages) {
    if (message.type === "assistant") {
      last = message
      continue
    }
    if (message.type !== "idle") continue
    if (last?.time.completed !== undefined && last.error === undefined) finals.push(last)
    last = undefined
  }
  if (last?.time.completed !== undefined && last.error === undefined) finals.push(last)
  return SubagentCompletion.texts(finals)
}

/** Restores an unclaimed running subagent row after restart as a held job with its existing notification id. */
export function rehydrate(
  jobs: Job.Interface,
  execution: SessionExecution.Interface,
  recovery: Recovery,
  options: {
    readonly notificationID: Job.Background["notificationID"]
    readonly stopTree?: StopTree
  },
) {
  const id = recovery.childSessionID
  return Effect.gen(function* () {
    yield* jobs.reserveSubagentSlot(recovery.parentSessionID, id)
    return yield* jobs.rehydrate({
      id,
      type: "subagent",
      title: recovery.description,
      recovery,
      notificationID: options.notificationID,
      background: true,
      held: true,
      run: interruptOnCancel(
        jobs,
        execution,
        id,
      )(jobs.awaitHeld(id).pipe(Effect.as(""))),
      cancel: cancelHook(jobs, execution, id, options.stopTree),
    })
  }).pipe(Effect.onExit((exit) => (Exit.isFailure(exit) ? jobs.releaseSubagentSlot(id) : Effect.void)))
}

const make = Effect.gen(function* () {
  const execution = yield* SessionExecution.Service
  const jobs = yield* Job.Service
  const sessions = yield* Session.Service
  const { stopTree } = SessionStopTree.make(sessions, jobs)
  // Jobs outlive the plugin that launched them. Fork with the global context too, rather
  // than retaining the caller's location.
  const context = yield* Effect.context<never>()

  return Service.of({
    start: (recovery, options) => {
      if (options?.background === false) {
        return Effect.gen(function* () {
          const capture = yield* sessions
            .messages({ sessionID: recovery.childSessionID, order: "asc" })
            .pipe(Effect.orElseSucceed(() => [] as SessionMessage.Info[]))
          const before = new Set(capture.map((message) => message.id))
          const result = sessions.messages({ sessionID: recovery.childSessionID, order: "asc" }).pipe(
            Effect.map((messages) =>
              finalReply(
                messages.filter((message) => !before.has(message.id)),
                options.join === true,
              ),
            ),
          )
          return yield* start(jobs, execution, recovery, { stopTree, background: false, result })
        }).pipe(Effect.setContext(context))
      }
      return start(jobs, execution, recovery, { stopTree, background: true }).pipe(Effect.setContext(context))
    },
    ...(execution.isShuttingDown === undefined ? {} : { isShuttingDown: execution.isShuttingDown }),
  })
})

export const layer = Layer.effect(Service, make)

export const node: LayerNode.Provider<Service, never, typeof Node.tags.values.global> = Node.makeGlobalNode({
  service: Service,
  layer,
  deps: [SessionExecution.node, Job.node, Session.node],
})
