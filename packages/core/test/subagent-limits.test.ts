import { describe, expect, test } from "bun:test"
import { Document, Info, type Entry } from "@opencode/schema/config"
import { ConfigExperimental } from "@opencode/schema/config/experimental"
import { ConfigNormalize } from "@opencode/core/config/normalize"
import { SubagentLimits } from "@opencode/core/subagent-limits"
import { Schema } from "effect"

const doc = (experimental: ConstructorParameters<typeof ConfigExperimental.Info>[0]) =>
  new Document({
    type: "document",
    info: new Info({ experimental: new ConfigExperimental.Info(experimental) }),
  })

describe("SubagentLimits", () => {
  test("defaults match taskfix: unlimited concurrency, fail over limit, depth 1", () => {
    expect(SubagentLimits.resolve([])).toEqual({ concurrency: -1, overLimit: "fail" })
    expect(SubagentLimits.depth([])).toBe(1)
    expect(SubagentLimits.concurrency([])).toBe(-1)
    expect(SubagentLimits.overLimit([])).toBe("fail")
  })

  test("accepts -1/0/N and fail/wait in the schema and rejects malformed values", () => {
    const decode = Schema.decodeUnknownSync(ConfigExperimental.Info)
    for (const value of [-1, 0, 1, 999999]) {
      expect(decode({ subagent_concurrency: value }).subagent_concurrency).toBe(value)
    }
    expect(decode({ subagent_over_limit: "fail" }).subagent_over_limit).toBe("fail")
    expect(decode({ subagent_over_limit: "wait" }).subagent_over_limit).toBe("wait")
    for (const value of [-2, "abc", 1.5, true, null]) {
      expect(() => decode({ subagent_concurrency: value })).toThrow()
    }
    for (const value of ["queue", "other", true, 1]) {
      expect(() => decode({ subagent_over_limit: value })).toThrow()
    }
    for (const value of [-1, 1.5, "2"]) {
      expect(() => decode({ subagent_depth: value })).toThrow()
    }
  })

  test("parser helpers reject malformed values but preserve valid edge values", () => {
    for (const value of [-2, "abc", 1.5, Number.NaN, undefined, null]) {
      expect(SubagentLimits.parseConcurrency(value)).toBeUndefined()
    }
    expect(SubagentLimits.parseConcurrency(-1)).toBe(-1)
    expect(SubagentLimits.parseConcurrency(0)).toBe(0)
    expect(SubagentLimits.parseConcurrency(999999)).toBe(999999)
    for (const value of ["bad", "", true, undefined]) expect(SubagentLimits.parseOverLimit(value)).toBeUndefined()
    for (const value of [-1, 1.5, "2", undefined]) expect(SubagentLimits.parseDepth(value)).toBeUndefined()
    expect(SubagentLimits.parseDepth(0)).toBe(0)
    expect(SubagentLimits.parseDepth(2)).toBe(2)
  })

  test("resolves each key independently with project precedence over global", () => {
    const global = doc({ subagent_concurrency: 2, subagent_over_limit: "wait", subagent_depth: 3 })
    const project = doc({ subagent_concurrency: 1 })
    expect(SubagentLimits.resolve([global, project])).toEqual({ concurrency: 1, overLimit: "wait" })
    expect(SubagentLimits.depth([global, project])).toBe(3)

    const projectOverride = doc({ subagent_over_limit: "fail" })
    expect(SubagentLimits.resolve([global, project, projectOverride])).toEqual({ concurrency: 1, overLimit: "fail" })

    const invalidProject = {
      type: "document",
      info: { experimental: { subagent_concurrency: -2 } },
    } as unknown as Entry
    expect(SubagentLimits.concurrency([global, invalidProject])).toBe(2)
  })

  test("migrates legacy top-level subagent_depth into experimental and lets native win", () => {
    const legacy = ConfigNormalize.normalize({ subagent_depth: 2 })
    expect(legacy.type).toBe("normalized")
    if (legacy.type !== "normalized") return
    expect((legacy.encoded as { readonly experimental?: unknown }).experimental).toEqual({ subagent_depth: 2 })

    const both = ConfigNormalize.normalize({ subagent_depth: 2, experimental: { subagent_depth: 3 } })
    expect(both.type).toBe("normalized")
    if (both.type !== "normalized") return
    expect((both.encoded as { readonly experimental?: unknown }).experimental).toEqual({ subagent_depth: 3 })
    expect(both.diagnostics).toContainEqual(
      expect.objectContaining({ path: ["experimental", "subagent_depth"] }),
    )
  })

  test("builds deterministic limit errors", () => {
    expect(SubagentLimits.limitError("disabled", 0)).toMatchObject({
      reason: "disabled",
      message: "Subagent concurrency limit reached (0).",
    })
    expect(SubagentLimits.limitError("limit", 3)).toMatchObject({
      reason: "limit",
      limit: 3,
      message: "Subagent concurrency limit reached (3).",
    })
    expect(SubagentLimits.limitError("cancelled", 0)).toMatchObject({
      reason: "cancelled",
      message: "Subagent cancelled while waiting for a concurrency slot.",
    })
  })
})
