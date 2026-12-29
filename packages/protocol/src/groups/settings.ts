import { ImageLimit } from "@opencode/schema/image-limit"
import { HttpApiEndpoint, OpenApi } from "effect/http-api"
import { ForbiddenError, InvalidRequestError } from "../errors.js"

const writeErrors = [InvalidRequestError, ForbiddenError] as const

/** Lives in the `server.experimental` group (see `groups/experimental.ts`). */
export const ImageLimitEndpoints = [
  HttpApiEndpoint.get("imageLimit.get", "/api/experimental/image-limit", {
    success: ImageLimit.Snapshot,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.imageLimit.get",
      summary: "Read image request limits",
      description:
        "Experimental. Return saved per-provider image request budgets. `available` is false on servers that do not own this setting.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.put("imageLimit.write", "/api/experimental/image-limit", {
    payload: ImageLimit.Write,
    success: ImageLimit.Snapshot,
    error: writeErrors,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.imageLimit.write",
      summary: "Set a provider image request limit",
      description:
        "Experimental. Set a provider's image request trigger in MiB (1 to 240), or pass null to reset it to the default. Available only on the managed desktop server.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("imageLimit.reset", "/api/experimental/image-limit/reset", {
    payload: ImageLimit.Reset,
    success: ImageLimit.Snapshot,
    error: writeErrors,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.imageLimit.reset",
      summary: "Reset a provider image request limit",
      description:
        "Experimental. Remove a provider's saved image request limit so it uses the default. Available only on the managed desktop server.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
]
