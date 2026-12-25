export * as SubagentAdmission from "./subagent-admission.js"

import { Event } from "@opencode/schema/config"
import { Effect, Stream } from "effect"
import { Bus } from "./bus.js"
import { CodeModeAgents } from "./codemode/agents.js"
import { Config } from "./config.js"
import type { SessionSchema } from "./session/schema.js"
import { Session } from "./session.js"
import { SessionEvent } from "./session/event.js"
import { SubagentLimits } from "./subagent-limits.js"

/** Current effective limits for a caller's Location; evaluated again each time a queued call retries. */
export const limits = (config: Config.Interface) =>
  config.entries().pipe(Effect.map((entries) => SubagentLimits.resolve(entries)))

/** Wakes a queued call when the config reloads or its Location's config sources change. */
export const refresh = (config: Config.Interface, bus: Bus.Interface) => () =>
  Effect.raceFirst(
    bus.subscribe(Event.Updated).pipe(Stream.runHead, Effect.asVoid),
    config.changes().pipe(Stream.runHead, Effect.asVoid),
  ).pipe(Effect.ignoreCause, Effect.asVoid)

/** Whether the parent session is closed or shutting down; a vanished parent counts as closed. */
export const parentClosed = (sessions: Session.Interface, parentID: SessionSchema.ID) =>
  sessions.get(parentID).pipe(
    Effect.map((session) => CodeModeAgents.isClosedWorker(session.id, session.metadata) || CodeModeAgents.isStopping(session.id)),
    Effect.orElseSucceed(() => true),
  )

/** Completes when the parent session is deleted or durably marked closed. */
const parentClosedSignal = (bus: Bus.Interface, parentID: SessionSchema.ID) =>
  bus
    .subscribe([SessionEvent.Deleted, SessionEvent.MetadataUpdated])
    .pipe(
      Stream.filterEffect((event) =>
        Effect.sync(() => {
          if (event.data.sessionID !== parentID) return false
          if (event.type === SessionEvent.Deleted.type) return true
          if (event.type === SessionEvent.MetadataUpdated.type)
            return CodeModeAgents.isClosedWorker(parentID, event.data.metadata)
          return false
        }),
      ),
      Stream.take(1),
      Stream.runHead,
      Effect.asVoid,
    )

/** Cooperative stop already present before admission starts. */
export const pendingCancel = (cancel: Effect.Effect<unknown> | undefined) =>
  cancel === undefined
    ? Effect.succeed(false)
    : Effect.raceFirst(cancel.pipe(Effect.as(true)), Effect.yieldNow.pipe(Effect.as(false)))

/** AbortSignal as a completion effect, matching V1's cancellable wait queue. */
export const abortSignal = (signal: AbortSignal) =>
  Effect.callback<void>((resume) => {
    if (signal.aborted) return resume(Effect.void)
    const abort = () => resume(Effect.void)
    signal.addEventListener("abort", abort, { once: true })
    return Effect.sync(() => signal.removeEventListener("abort", abort))
  })

export const signalPending = (signal: AbortSignal) => Effect.sync(() => signal.aborted)

/** Wait racing a parent close signal or the caller's own cooperative stop. */
export const cancelSignal = (
  cancel: Effect.Effect<unknown> | undefined,
  bus: Bus.Interface,
  parentID: SessionSchema.ID,
) => {
  const closed = parentClosedSignal(bus, parentID)
  return cancel === undefined ? closed : Effect.raceFirst(cancel.pipe(Effect.asVoid), closed)
}
