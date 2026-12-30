export * as SessionOutputTokenLimit from "./output-token-limit.js"

import { OutputTokenLimit } from "@opencode/schema/output-token-limit"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Context, Effect, Layer, Schema, Semaphore } from "effect"
import { App } from "../app.js"
import { KV } from "../kv.js"

export const ENV = "OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX"
export const DEFAULT_TOKENS = OutputTokenLimit.DEFAULT_TOKENS
export const KEY = "session.outputTokenLimit.settings"

/** WSL distributions run Desktop's plugin sidecar with OPENCODE_CLIENT=desktop, but WSL uses its own configuration. */
const isWsl = (env: Record<string, string | undefined>) =>
  env.WSL_DISTRO_NAME !== undefined || env.WSL_INTEROP !== undefined

/** The desktop's managed native sidecar identifies itself with OPENCODE_CLIENT=desktop. */
export const isManagedName = (name: string, env: Record<string, string | undefined> = process.env) =>
  name === "desktop" && !isWsl(env)

/** The environment value when valid, otherwise the 32 000 fallback. */
export const fallbackTokens = (env: Record<string, string | undefined> = process.env) =>
  OutputTokenLimit.parseEnv(env[ENV]) ?? DEFAULT_TOKENS

export class InvalidTokensError extends Schema.TaggedError<InvalidTokensError>()(
  "SessionOutputTokenLimit.InvalidTokensError",
  { message: Schema.String },
) {}

export class UnavailableError extends Schema.TaggedError<UnavailableError>()(
  "SessionOutputTokenLimit.UnavailableError",
  { message: Schema.String },
) {}

export type Error = InvalidTokensError | UnavailableError

export interface Interface {
  readonly available: () => boolean
  readonly read: () => Effect.Effect<OutputTokenLimit.Snapshot>
  readonly write: (limitTokens: number | null) => Effect.Effect<OutputTokenLimit.Snapshot, Error>
  readonly reset: () => Effect.Effect<OutputTokenLimit.Snapshot, Error>
  /** Effective cap: the saved managed override, then a valid environment value, then 32 000. */
  readonly limit: () => Effect.Effect<number>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/SessionOutputTokenLimit") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const app = yield* App.Service
    const kv = yield* KV.Service
    const managed = isManagedName(app.name)
    let saved: OutputTokenLimit.LimitTokens | null = managed
      ? OutputTokenLimit.parseSaved(yield* kv.get(KEY))
      : null
    const semaphore = Semaphore.makeUnsafe(1)

    const snapshot = (): OutputTokenLimit.Snapshot => {
      const fallback = fallbackTokens()
      const value = managed ? saved : null
      return {
        available: managed,
        value,
        fallback,
        effective: value ?? fallback,
        defaultTokens: DEFAULT_TOKENS,
        minimumTokens: OutputTokenLimit.MIN_TOKENS,
      }
    }

    const unavailable = () =>
      Effect.fail(
        new UnavailableError({
          message: "Output token limit settings are available only on the managed desktop server",
        }),
      )

    const persist = (next: OutputTokenLimit.LimitTokens | null) =>
      Effect.gen(function* () {
        if (next === null) yield* kv.remove(KEY)
        else yield* kv.set(KEY, next)
        saved = next
      })

    return Service.of({
      available: () => managed,
      read: () => Effect.succeed(snapshot()),
      write: (limitTokens) =>
        Effect.gen(function* () {
          if (!managed) return yield* unavailable()
          if (limitTokens !== null && !OutputTokenLimit.validTokens(limitTokens))
            return yield* new InvalidTokensError({ message: "Output token limit must be a positive integer" })
          return yield* semaphore.withPermit(
            Effect.gen(function* () {
              if (limitTokens === saved) return snapshot()
              yield* persist(limitTokens)
              return snapshot()
            }),
          )
        }),
      reset: () =>
        Effect.gen(function* () {
          if (!managed) return yield* unavailable()
          return yield* semaphore.withPermit(
            Effect.gen(function* () {
              if (saved === null) return snapshot()
              yield* persist(null)
              return snapshot()
            }),
          )
        }),
      limit: () => Effect.succeed(managed && saved !== null ? saved : fallbackTokens()),
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [App.node, KV.node] })
