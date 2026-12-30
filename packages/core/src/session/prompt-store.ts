export * as SessionPromptStore from "./prompt-store.js"

import { PromptCatalog } from "@opencode/schema/prompt-catalog"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Context, Effect, Layer, Schema, Semaphore } from "effect"
import { App } from "../app.js"
import { KV } from "../kv.js"
import { SessionPromptCatalog as Registry } from "./prompt-catalog.js"
import { PromptOverrides } from "./prompt-overrides.js"

export const KEY = "session.promptCatalog.overrides"

/** The managed desktop sidecar identifies itself with OPENCODE_CLIENT=desktop. */
const isManagedName = (name: string) => name === "desktop"

export class InvalidPromptError extends Schema.TaggedError<InvalidPromptError>()(
  "SessionPromptStore.InvalidPromptError",
  { message: Schema.String, field: Schema.optional(Schema.String) },
) {}

export class UnsupportedPromptError extends Schema.TaggedError<UnsupportedPromptError>()(
  "SessionPromptStore.UnsupportedPromptError",
  { message: Schema.String },
) {}

export class PromptConflictError extends Schema.TaggedError<PromptConflictError>()(
  "SessionPromptStore.PromptConflictError",
  { message: Schema.String, promptID: Schema.String },
) {}

export class UnavailableError extends Schema.TaggedError<UnavailableError>()(
  "SessionPromptStore.UnavailableError",
  { message: Schema.String },
) {}

export type Error = InvalidPromptError | UnsupportedPromptError | PromptConflictError | UnavailableError

export interface Interface {
  readonly available: () => boolean
  readonly read: () => Effect.Effect<PromptCatalog.Snapshot>
  readonly save: (
    id: string,
    text: string | null,
    expected: string | null,
  ) => Effect.Effect<PromptCatalog.Snapshot, Error>
  readonly reset: (id: string, expected: string | null) => Effect.Effect<PromptCatalog.Snapshot, Error>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/SessionPromptStore") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const app = yield* App.Service
    const kv = yield* KV.Service
    const managed = isManagedName(app.name)
    let values: Record<string, string> = managed ? PromptCatalog.parseOverrides(yield* kv.get(KEY)) : {}
    PromptOverrides.setOverrides(managed ? values : {})
    yield* Effect.addFinalizer(() => Effect.sync(() => PromptOverrides.clearOverrides()))
    const semaphore = Semaphore.makeUnsafe(1)

    const snapshot = () => Registry.snapshot(values, managed)

    const invalid = (message: string, field: string) =>
      Effect.fail(new InvalidPromptError({ message, field }))

    const unavailable = () =>
      Effect.fail(
        new UnavailableError({
          message: "Built-in prompt settings are available only on the managed desktop server",
        }),
      )

    const requireEntry = (id: string) => {
      if (!PromptCatalog.validId(id)) return invalid("Prompt ID must be a stable lowercase dot-separated identifier", "id")
      const entry = Registry.definition(id)
      if (!entry) return invalid(`Unknown built-in prompt: ${id}`, "id")
      if (!entry.overrideSupported)
        return Effect.fail(
          new UnsupportedPromptError({
            message: entry.incompatibility ?? `Built-in prompt ${id} does not support overriding`,
          }),
        )
      return Effect.succeed(entry)
    }

    const requireExpected = (expected: unknown) => {
      if (expected !== null && typeof expected !== "string")
        return invalid("Expected previous override text must be a string or null", "expected")
      return Effect.void
    }

    // A single KV row is the durable store for every override. It is written before the in-memory value and
    // live override map change, so a rejected or failed write keeps the effective text unchanged.
    const persist = (next: Record<string, string>) =>
      Effect.gen(function* () {
        if (Object.keys(next).length === 0) yield* kv.remove(KEY)
        else yield* kv.set(KEY, next)
        values = next
        PromptOverrides.setOverrides(next)
      })

    return Service.of({
      available: () => managed,
      read: () => Effect.succeed(snapshot()),
      save: (id, text, expected) =>
        Effect.gen(function* () {
          if (!managed) return yield* unavailable()
          const entry = yield* requireEntry(id)
          yield* requireExpected(expected)
          if (text !== null && !PromptCatalog.validText(text))
            return yield* invalid(
              `Prompt text must be non-empty and at most ${PromptCatalog.MAX_TEXT_LENGTH} characters`,
              "text",
            )
          return yield* semaphore.withPermit(
            Effect.gen(function* () {
              const current = values[id] ?? null
              if (expected !== current)
                return yield* new PromptConflictError({
                  message: "The built-in prompt override changed in another window",
                  promptID: id,
                })
              const nextOverride = text === null ? undefined : text === entry.defaultText ? undefined : text
              if ((nextOverride ?? null) === current) return snapshot()
              const next = { ...values }
              if (nextOverride === undefined) delete next[id]
              else next[id] = nextOverride
              yield* persist(next)
              return snapshot()
            }),
          )
        }),
      reset: (id, expected) =>
        Effect.gen(function* () {
          if (!managed) return yield* unavailable()
          yield* requireEntry(id)
          yield* requireExpected(expected)
          return yield* semaphore.withPermit(
            Effect.gen(function* () {
              const current = values[id] ?? null
              if (expected !== current)
                return yield* new PromptConflictError({
                  message: "The built-in prompt override changed in another window",
                  promptID: id,
                })
              if (current === null) return snapshot()
              const next = { ...values }
              delete next[id]
              yield* persist(next)
              return snapshot()
            }),
          )
        }),
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [App.node, KV.node] })
