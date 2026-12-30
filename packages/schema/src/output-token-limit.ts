export * as OutputTokenLimit from "./output-token-limit.js"

import { Schema } from "effect"

/** Default output cap for the built-in managed server and the fallback when the environment value is invalid. */
export const DEFAULT_TOKENS = 32_000
export const MIN_TOKENS = 1
/** V1 accepts any positive safe integer; the model's own output limit stays the per-request ceiling. */
export const MAX_TOKENS = Number.MAX_SAFE_INTEGER

export const LimitTokens = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(MIN_TOKENS),
  Schema.isLessThanOrEqualTo(MAX_TOKENS),
).annotate({ identifier: "OutputTokenLimit.LimitTokens" })
export type LimitTokens = typeof LimitTokens.Type

export interface Snapshot extends Schema.Schema.Type<typeof Snapshot> {}
export const Snapshot = Schema.Struct({
  /** Whether the server is the managed desktop server that owns this setting. */
  available: Schema.Boolean,
  /** Saved positive integer override, or null when no override is saved. */
  value: Schema.NullOr(LimitTokens),
  /** OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX when valid, otherwise `defaultTokens`. */
  fallback: LimitTokens,
  /** `value` when saved, otherwise `fallback`; the cap applied to requests on this server. */
  effective: LimitTokens,
  defaultTokens: LimitTokens,
  minimumTokens: LimitTokens,
}).annotate({ identifier: "OutputTokenLimit.Snapshot" })

export interface Write extends Schema.Schema.Type<typeof Write> {}
export const Write = Schema.Struct({
  /** A saved positive integer output cap, or null to remove the saved override. */
  limitTokens: Schema.NullOr(LimitTokens),
}).annotate({ identifier: "OutputTokenLimit.Write" })

export const validTokens = (value: unknown): value is LimitTokens =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= MIN_TOKENS && value <= MAX_TOKENS

/** Reads a persisted override, ignoring anything that is not a positive safe integer. */
export const parseSaved = (value: unknown): LimitTokens | null => (validTokens(value) ? value : null)

/** V1 parsed the environment value as a number and accepted only positive integers. */
export const parseEnv = (value: string | undefined): LimitTokens | null => {
  if (value === undefined) return null
  const parsed = Number(value)
  return validTokens(parsed) ? parsed : null
}
