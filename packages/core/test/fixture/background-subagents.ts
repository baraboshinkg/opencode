import { Config } from "@opencode/core/config"
import { Document, Info } from "@opencode/schema/config"
import { Schema } from "effect"

export const enabledBackgroundSubagentsDocument = new Document({
  type: "document",
  info: Schema.decodeUnknownSync(Info)({ experimental: { background_subagents: true } }),
})

export const enabledBackgroundSubagentsLayer = Config.testLayer([enabledBackgroundSubagentsDocument])

export function withBackgroundSubagents(config: Record<string, unknown> = {}): Record<string, unknown> {
  const experimental = config.experimental
  return {
    ...config,
    experimental: {
      background_subagents: true,
      ...(experimental !== null && typeof experimental === "object" && !Array.isArray(experimental)
        ? (experimental as Record<string, unknown>)
        : {}),
    },
  }
}
