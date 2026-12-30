export * as PromptCatalog from "./prompt-catalog.js"

import { Schema } from "effect"
import { optional } from "./schema.js"

/** Longest override text accepted by the managed prompt store. */
export const MAX_TEXT_LENGTH = 100_000

/** Stable dot-separated built-in prompt ID. Tool field paths keep their property names and `[]`/variant brackets. */
export const ID = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._\[\]-]{0,200}$/u),
).annotate({ identifier: "PromptCatalog.ID" })
export type ID = typeof ID.Type

/** Exact built-in prompt text or template. */
export const Text = Schema.String.check(Schema.isMaxLength(MAX_TEXT_LENGTH)).annotate({
  identifier: "PromptCatalog.Text",
})
export type Text = typeof Text.Type

export interface Entry extends Schema.Schema.Type<typeof Entry> {}
export const Entry = Schema.Struct({
  /** Stable TASK-07 inventory identifier. */
  id: ID,
  /** Prompt family: system, agent, title, generate, compaction, runner, command, goal, tools. */
  group: Schema.String,
  /** File or symbol that owns the built-in default text. */
  owner: Schema.String,
  /** Actual substitution site and supported placeholders. */
  substitution: Schema.String,
  /** Request kinds that use this template. */
  requestKinds: Schema.Array(Schema.String),
  /** Exact built-in default text/template from the current V2 source. */
  defaultText: Text,
  /** Saved override text, or null when the built-in default is active. */
  override: Schema.NullOr(Text),
  /** Effective text: the saved override when present, otherwise defaultText. */
  effectiveText: Text,
  /** Whether an override at this ID is applied by the managed server. */
  overrideSupported: Schema.Boolean,
  /** Explicit reason when the entry is incompatible with overriding. */
  incompatibility: optional(Schema.String),
}).annotate({ identifier: "PromptCatalog.Entry" })

export interface Incompatible extends Schema.Schema.Type<typeof Incompatible> {}
export const Incompatible = Schema.Struct({
  /** Prompt or family ID/pattern that cannot be overridden. */
  id: Schema.String,
  /** Request kind(s) affected. */
  requestKinds: Schema.Array(Schema.String),
  /** Explicit reason the kind is not override-compatible or has no built-in default. */
  reason: Schema.String,
}).annotate({ identifier: "PromptCatalog.Incompatible" })

export interface Snapshot extends Schema.Schema.Type<typeof Snapshot> {}
export const Snapshot = Schema.Struct({
  /** Whether the server is the managed desktop server that owns overrides. */
  available: Schema.Boolean,
  entries: Schema.Array(Entry),
  /** Explicitly listed request kinds/IDs incompatible with overriding or without a built-in default. */
  incompatible: Schema.Array(Incompatible),
  maxTextLength: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
}).annotate({ identifier: "PromptCatalog.Snapshot" })

export interface Save extends Schema.Schema.Type<typeof Save> {}
export const Save = Schema.Struct({
  id: ID,
  /** New override text, null to clear the override, or the exact default text to restore default. */
  text: Schema.NullOr(Text),
  /** Previous override text from the snapshot (null for no override); mismatch is a conflict. */
  expected: Schema.NullOr(Schema.String),
}).annotate({ identifier: "PromptCatalog.Save" })

export interface Reset extends Schema.Schema.Type<typeof Reset> {}
export const Reset = Schema.Struct({
  id: ID,
  /** Previous override text from the snapshot (null for no override); mismatch is a conflict. */
  expected: Schema.NullOr(Schema.String),
}).annotate({ identifier: "PromptCatalog.Reset" })

export const validId = (value: unknown): value is ID =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._\[\]-]{0,200}$/u.test(value)

export const validText = (value: unknown): value is Text =>
  typeof value === "string" && value.length <= MAX_TEXT_LENGTH && value.trim().length > 0

export const parseOverrides = (value: unknown): Record<string, string> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => validId(entry[0]) && validText(entry[1])),
  )
}
