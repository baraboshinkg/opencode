export * as SessionImageLimit from "./image-limit.js"

import { ImageLimit } from "@opencode/schema/image-limit"
import type { Provider } from "@opencode/schema/provider"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Context, Effect, Layer, Schema, Semaphore } from "effect"
import { App } from "../app.js"
import { KV } from "../kv.js"

export const MIB = 1024 * 1024
export const TARGET_SHARE = 0.6
// The WebSocket model transport rejects a single frame above 16 MiB (packages/ai/src/route/transport/websocket.ts).
export const WEBSOCKET_FRAME_LIMIT_BYTES = 16 * 1024 * 1024
export const KEY = "session.imageLimit.settings"

export interface Window {
  readonly trigger: number
  readonly target: number
}

export interface WindowInput {
  readonly configuredMiB?: number
  readonly transport?: Provider.Transport
  readonly learnedTrigger?: number
}

/**
 * Effective image budget for one request: the configured per-provider limit, capped by a learned provider byte
 * limit and the WebSocket transport frame limit when either is lower. The target is always 60% of that effective
 * trigger, including when a lower limit reduced it.
 */
export const window = (input: WindowInput = {}): Window => {
  const configured = (input.configuredMiB ?? ImageLimit.DEFAULT_MIB) * MIB
  const transport = input.transport === "websocket" ? WEBSOCKET_FRAME_LIMIT_BYTES : Number.POSITIVE_INFINITY
  const learned =
    input.learnedTrigger !== undefined && Number.isFinite(input.learnedTrigger)
      ? Math.max(0, input.learnedTrigger)
      : Number.POSITIVE_INFINITY
  const trigger = Math.max(0, Math.floor(Math.min(configured, transport, learned)))
  return { trigger, target: Math.floor(trigger * TARGET_SHARE) }
}

/** The desktop's managed sidecar identifies itself with OPENCODE_CLIENT=desktop. */
export const isManagedName = (name: string) => name === "desktop"

export class InvalidProviderError extends Schema.TaggedError<InvalidProviderError>()(
  "SessionImageLimit.InvalidProviderError",
  { message: Schema.String },
) {}

export class InvalidLimitError extends Schema.TaggedError<InvalidLimitError>()(
  "SessionImageLimit.InvalidLimitError",
  { message: Schema.String },
) {}

export class UnavailableError extends Schema.TaggedError<UnavailableError>()(
  "SessionImageLimit.UnavailableError",
  { message: Schema.String },
) {}

export type Error = InvalidProviderError | InvalidLimitError | UnavailableError

export interface Interface {
  readonly available: () => boolean
  readonly read: () => Effect.Effect<ImageLimit.Snapshot>
  readonly write: (
    providerID: string,
    limitMiB: number | null,
  ) => Effect.Effect<ImageLimit.Snapshot, InvalidProviderError | InvalidLimitError | UnavailableError>
  readonly reset: (providerID: string) => Effect.Effect<ImageLimit.Snapshot, InvalidProviderError | UnavailableError>
  /** Saved MiB override for the provider on the managed server, or undefined to use the default. */
  readonly setting: (providerID: string) => Effect.Effect<number | undefined>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/SessionImageLimit") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const app = yield* App.Service
    const kv = yield* KV.Service
    const managed = isManagedName(app.name)
    let values: Record<string, ImageLimit.LimitMiB> = managed ? ImageLimit.parseLimits(yield* kv.get(KEY)) : {}
    const semaphore = Semaphore.makeUnsafe(1)

    const snapshot = () =>
      ({
        available: managed,
        values: { ...values },
        defaultMiB: ImageLimit.DEFAULT_MIB,
        minimumMiB: ImageLimit.MIN_MIB,
        maximumMiB: ImageLimit.MAX_MIB,
      }) satisfies ImageLimit.Snapshot

    const requireProvider = (providerID: string) => {
      if (!ImageLimit.validProviderID(providerID))
        return Effect.fail(
          new InvalidProviderError({ message: "Image limit provider ID must be 1 to 256 characters without spaces" }),
        )
      return Effect.void
    }

    const unavailable = () =>
      Effect.fail(
        new UnavailableError({
          message: "Image limit settings are available only on the managed desktop server",
        }),
      )

    const persist = (next: Record<string, ImageLimit.LimitMiB>) =>
      Effect.suspend(() => {
        values = next
        if (Object.keys(next).length === 0) return kv.remove(KEY)
        return kv.set(KEY, next).pipe(Effect.asVoid)
      })

    return Service.of({
      available: () => managed,
      read: () => Effect.succeed(snapshot()),
      write: (providerID, limitMiB) =>
        Effect.gen(function* () {
          yield* requireProvider(providerID)
          if (limitMiB !== null && !ImageLimit.validLimitMiB(limitMiB))
            return yield* new InvalidLimitError({
              message: `Image limit must be an integer from ${ImageLimit.MIN_MIB} to ${ImageLimit.MAX_MIB} MiB`,
            })
          if (!managed) return yield* unavailable()
          return yield* semaphore.withPermit(
            Effect.gen(function* () {
              const next = { ...values }
              if (limitMiB === null) delete next[providerID]
              else next[providerID] = limitMiB
              yield* persist(next)
              return snapshot()
            }),
          )
        }),
      reset: (providerID) =>
        Effect.gen(function* () {
          yield* requireProvider(providerID)
          if (!managed) return yield* unavailable()
          return yield* semaphore.withPermit(
            Effect.gen(function* () {
              const next = { ...values }
              delete next[providerID]
              yield* persist(next)
              return snapshot()
            }),
          )
        }),
      setting: (providerID) => Effect.succeed(managed ? values[providerID] : undefined),
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [App.node, KV.node] })
