import { ImageLimit } from "@opencode/schema/image-limit"
import { OutputTokenLimit } from "@opencode/schema/output-token-limit"
import { PromptCatalog } from "@opencode/schema/prompt-catalog"
import { HttpApiEndpoint, OpenApi } from "effect/http-api"
import { ConflictError, ForbiddenError, InvalidRequestError } from "../errors.js"

const writeErrors = [InvalidRequestError, ForbiddenError] as const
const promptWriteErrors = [InvalidRequestError, ForbiddenError, ConflictError] as const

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

export const OutputTokenLimitEndpoints = [
  HttpApiEndpoint.get("outputTokenLimit.get", "/api/experimental/output-token-limit", {
    success: OutputTokenLimit.Snapshot,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.outputTokenLimit.get",
      summary: "Read the output token limit",
      description:
        "Experimental. Return the saved output token override, the environment/default fallback and the effective cap. `available` is false on servers that do not own this setting.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.put("outputTokenLimit.write", "/api/experimental/output-token-limit", {
    payload: OutputTokenLimit.Write,
    success: OutputTokenLimit.Snapshot,
    error: writeErrors,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.outputTokenLimit.write",
      summary: "Set the output token limit",
      description:
        "Experimental. Save a positive integer output token cap, or pass null to remove the saved override so the environment value or 32 000 applies. Available only on the managed desktop server.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("outputTokenLimit.reset", "/api/experimental/output-token-limit/reset", {
    success: OutputTokenLimit.Snapshot,
    error: writeErrors,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.outputTokenLimit.reset",
      summary: "Reset the output token limit",
      description:
        "Experimental. Remove the saved output token override so the server uses OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX when valid, otherwise 32 000. Available only on the managed desktop server.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
]

export const PromptCatalogEndpoints = [
  HttpApiEndpoint.get("promptCatalog.get", "/api/experimental/prompt-catalog", {
    success: PromptCatalog.Snapshot,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.promptCatalog.get",
      summary: "Read the built-in prompt catalog",
      description:
        "Experimental. Return the acting V2 built-in prompt catalog with exact defaults, saved overrides and effective text, plus explicit incompatible kinds. `available` is false on servers that do not own this setting.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.put("promptCatalog.save", "/api/experimental/prompt-catalog", {
    payload: PromptCatalog.Save,
    success: PromptCatalog.Snapshot,
    error: promptWriteErrors,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.promptCatalog.save",
      summary: "Save a built-in prompt override",
      description:
        "Experimental. Save override text for a built-in prompt, clearing it with null or the exact default text. `expected` is the previous override text from the snapshot; a mismatch is a 409 ConflictError. Available only on the managed desktop server.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("promptCatalog.reset", "/api/experimental/prompt-catalog/reset", {
    payload: PromptCatalog.Reset,
    success: PromptCatalog.Snapshot,
    error: promptWriteErrors,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.promptCatalog.reset",
      summary: "Reset a built-in prompt override",
      description:
        "Experimental. Remove a saved built-in prompt override so it uses the exact default. `expected` is the previous override text from the snapshot; a mismatch is a 409 ConflictError. Available only on the managed desktop server.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
]
