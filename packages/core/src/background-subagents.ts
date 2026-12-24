export * as BackgroundSubagents from "./background-subagents.js"

import type { Entry } from "@opencode/schema/config"
import type { SessionSchema } from "./session/schema.js"

/** Session metadata key that stores a per-session background subagent override. */
export const metadataKey = "backgroundSubagents"

/**
 * Whether this server implements the session-scoped override contract. A server without it
 * never permits background subagent work, so clients treat an absent capability as disabled.
 */
export const sessionCapability = true

export type Source =
  | "capability"
  | "session"
  | "config"
  | "env_background_subagents"
  | "env_experimental"
  | "default"

export type Result = {
  readonly enabled: boolean
  readonly source: Source
}

export type Capabilities = {
  readonly sessionBackgroundSubagents?: boolean
}

/** Reads an explicit session override; absent or malformed metadata stays undefined rather than false. */
export function sessionOverride(metadata: SessionSchema.Metadata | undefined): boolean | undefined {
  const value = metadata?.[metadataKey]
  return typeof value === "boolean" ? value : undefined
}

/** Reads `experimental.background_subagents` from the highest-priority config document that sets it. */
export function configOverride(entries: readonly Entry[]): boolean | undefined {
  for (const entry of entries.toReversed()) {
    if (entry.type !== "document") continue
    const experimental = entry.info.experimental
    if (experimental === undefined || !Object.hasOwn(experimental, "background_subagents")) continue
    if (typeof experimental.background_subagents === "boolean") return experimental.background_subagents
  }
  return undefined
}

const truthy = new Set(["true", "yes", "on", "1", "y"])
const falsy = new Set(["false", "no", "off", "0", "n"])

/** Parses an environment switch the same way V1's boolean config accepted it. */
export function parseEnv(value: string | undefined): boolean | undefined {
  if (value === undefined) return undefined
  const normalized = value.trim().toLowerCase()
  if (truthy.has(normalized)) return true
  if (falsy.has(normalized)) return false
  return undefined
}

export function envOverride(env: Readonly<Record<string, string | undefined>>): {
  readonly enabled: boolean
  readonly source: "env_background_subagents" | "env_experimental"
} | undefined {
  const direct = parseEnv(env.OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS)
  if (direct !== undefined) return { enabled: direct, source: "env_background_subagents" }
  const broad = parseEnv(env.OPENCODE_EXPERIMENTAL)
  if (broad !== undefined) return { enabled: broad, source: "env_experimental" }
  return undefined
}

export function resolve(input: {
  readonly metadata?: SessionSchema.Metadata
  readonly entries?: readonly Entry[]
  readonly env?: Readonly<Record<string, string | undefined>>
  /** An absent/false capability means this server cannot honor background subagents at all. */
  readonly capabilities?: Capabilities
}): Result {
  if (input.capabilities !== undefined && input.capabilities.sessionBackgroundSubagents !== sessionCapability)
    return { enabled: false, source: "capability" }

  const session = sessionOverride(input.metadata)
  if (session !== undefined) return { enabled: session, source: "session" }

  const config = configOverride(input.entries ?? [])
  if (config !== undefined) return { enabled: config, source: "config" }

  const env = envOverride(input.env ?? process.env)
  if (env !== undefined) return env

  return { enabled: false, source: "default" }
}

export function disabledMessage(metadata: SessionSchema.Metadata | undefined, capabilities?: Capabilities) {
  if (capabilities !== undefined && capabilities.sessionBackgroundSubagents !== sessionCapability)
    return "Background subagents are unavailable: this server does not support session background subagents"
  if (sessionOverride(metadata) === false) return "Background subagents are disabled for this session"
  return 'Background subagents are disabled. Enable experimental.background_subagents in opencode.jsonc or OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS=true when the config setting is absent'
}
