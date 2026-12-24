import { Location } from "@opencode/schema/location"
import { Schema } from "effect"
import { HttpApiEndpoint, OpenApi } from "effect/http-api"
import { LocationNotFoundError } from "../errors.js"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

export const ExperimentalCapabilities = Schema.Struct({
  backgroundSubagents: Schema.Boolean.annotate({
    description:
      "Effective default for new sessions at this location, from the location's config or the environment.",
  }),
  sessionBackgroundSubagents: Schema.optional(Schema.Boolean).annotate({
    description:
      "Whether sessions at this location can override the setting through session metadata. Clients treat an absent value as unsupported.",
  }),
}).annotate({ identifier: "ExperimentalCapabilities" })

/** Lives in the `server.experimental` group (see `groups/experimental.ts`). */
export const CapabilitiesEndpoint = HttpApiEndpoint.get(
  "experimental.capabilities.get",
  "/api/experimental/capabilities",
  {
    query: LocationQuery,
    success: Location.response(ExperimentalCapabilities),
    error: LocationNotFoundError,
  },
)
  .annotateMerge(locationQueryOpenApi)
  .annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.capabilities.get",
      summary: "Get experimental capabilities",
      description:
        "Return the experimental capabilities of the requested location and the effective default background subagents setting for new sessions there. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  )
