export * as SubagentLimits from "./subagent-limits.js"

import type { Entry } from "@opencode/schema/config"
import { Schema } from "effect"

export type OverLimit = "fail" | "wait"

export type Limits = {
  readonly concurrency: number
  readonly overLimit: OverLimit
}

export const defaultConcurrency = -1
export const defaultOverLimit: OverLimit = "fail"
export const defaultDepth = 1

export class LimitError extends Schema.TaggedError<LimitError>()("SubagentLimits.LimitError", {
  reason: Schema.Literals(["disabled", "limit", "cancelled"]),
  limit: Schema.Int,
  message: Schema.String,
}) {}

export function parseConcurrency(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= -1 ? value : undefined
}

export function parseOverLimit(value: unknown): OverLimit | undefined {
  return value === "fail" || value === "wait" ? value : undefined
}

export function parseDepth(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined
}

/** Per-key project/global precedence: the highest-priority document that sets the key wins. */
export function concurrency(entries: readonly Entry[]): number {
  for (const entry of entries.toReversed()) {
    if (entry.type !== "document") continue
    const experimental = entry.info.experimental
    if (experimental === undefined || !Object.hasOwn(experimental, "subagent_concurrency")) continue
    const value = parseConcurrency(experimental.subagent_concurrency)
    if (value !== undefined) return value
  }
  return defaultConcurrency
}

export function overLimit(entries: readonly Entry[]): OverLimit {
  for (const entry of entries.toReversed()) {
    if (entry.type !== "document") continue
    const experimental = entry.info.experimental
    if (experimental === undefined || !Object.hasOwn(experimental, "subagent_over_limit")) continue
    const value = parseOverLimit(experimental.subagent_over_limit)
    if (value !== undefined) return value
  }
  return defaultOverLimit
}

export function resolve(entries: readonly Entry[]): Limits {
  return { concurrency: concurrency(entries), overLimit: overLimit(entries) }
}

export function depth(entries: readonly Entry[]): number {
  for (const entry of entries.toReversed()) {
    if (entry.type !== "document") continue
    const experimental = entry.info.experimental
    if (experimental === undefined || !Object.hasOwn(experimental, "subagent_depth")) continue
    const value = parseDepth(experimental.subagent_depth)
    if (value !== undefined) return value
  }
  return defaultDepth
}

export function limitError(reason: LimitError["reason"], limit: number): LimitError {
  const message =
    reason === "disabled"
      ? "Subagent concurrency limit reached (0)."
      : reason === "limit"
        ? `Subagent concurrency limit reached (${limit}).`
        : "Subagent cancelled while waiting for a concurrency slot."
  return new LimitError({ reason, limit, message })
}
