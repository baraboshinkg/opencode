import { BackgroundSubagents } from "@opencode/core/background-subagents"
import { Config } from "@opencode/core/config"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { AbsolutePath } from "@opencode/core/schema"
import { Effect } from "effect"
import type { HttpServerRequest } from "effect/http"
import { locationErrors, requestRef, response } from "../location"

/** `experimental.capabilities.get` in the `server.experimental` group. */
export const makeCapabilities = Effect.gen(function* () {
  const locations = yield* LocationServiceMap.Service

  return {
    get: Effect.fn("CapabilitiesHandler.get")(function* (
      query: { readonly location?: { readonly directory?: string } },
      request: HttpServerRequest.HttpServerRequest,
    ) {
      const ref =
        query.location?.directory === undefined
          ? requestRef(request)
          : Location.Ref.make({ directory: AbsolutePath.make(query.location.directory) })
      return yield* Effect.gen(function* () {
        const config = yield* Config.Service
        const entries = yield* config.entries()
        const resolved = BackgroundSubagents.resolve({ entries, env: process.env })
        return yield* response(
          Effect.succeed({
            backgroundSubagents: resolved.enabled,
            sessionBackgroundSubagents: BackgroundSubagents.sessionCapability,
          }),
        )
      }).pipe(Effect.provide(locations.get(ref)), locationErrors)
    }),
  }
})
