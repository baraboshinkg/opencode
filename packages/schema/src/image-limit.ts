export * as ImageLimit from "./image-limit.js"

import { Schema } from "effect"

/** Default per-provider image request budget, in MiB. */
export const DEFAULT_MIB = 25
export const MIN_MIB = 1
export const MAX_MIB = 240

export const ProviderID = Schema.String.check(
  Schema.isPattern(/^[^\s\u0000]{1,256}$/u),
).annotate({ identifier: "ImageLimit.ProviderID" })
export type ProviderID = typeof ProviderID.Type

export const LimitMiB = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(MIN_MIB),
  Schema.isLessThanOrEqualTo(MAX_MIB),
).annotate({ identifier: "ImageLimit.LimitMiB" })
export type LimitMiB = typeof LimitMiB.Type

export interface Snapshot extends Schema.Schema.Type<typeof Snapshot> {}
export const Snapshot = Schema.Struct({
  /** Whether the server is the managed desktop server that owns this setting. */
  available: Schema.Boolean,
  /** Saved per-provider values, in MiB. Providers without an entry use `defaultMiB`. */
  values: Schema.Record(Schema.String, LimitMiB),
  defaultMiB: LimitMiB,
  minimumMiB: LimitMiB,
  maximumMiB: LimitMiB,
}).annotate({ identifier: "ImageLimit.Snapshot" })

export interface Write extends Schema.Schema.Type<typeof Write> {}
export const Write = Schema.Struct({
  providerID: ProviderID,
  /** A saved limit, or null to reset the provider to the default. */
  limitMiB: Schema.NullOr(LimitMiB),
}).annotate({ identifier: "ImageLimit.Write" })

export interface Reset extends Schema.Schema.Type<typeof Reset> {}
export const Reset = Schema.Struct({
  providerID: ProviderID,
}).annotate({ identifier: "ImageLimit.Reset" })

export const validLimitMiB = (value: unknown): value is LimitMiB =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= MIN_MIB && value <= MAX_MIB

export const validProviderID = (value: unknown): value is ProviderID =>
  typeof value === "string" && value.length > 0 && value.length <= 256 && !/[\s\u0000]/u.test(value)

export const parseLimits = (value: unknown): Record<string, LimitMiB> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, LimitMiB] => validProviderID(entry[0]) && validLimitMiB(entry[1]),
    ),
  )
}
