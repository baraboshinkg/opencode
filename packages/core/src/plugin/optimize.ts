export * as OptimizePlugin from "./optimize.js"

import { define, type Context } from "@opencode/plugin/effect/plugin"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { Model } from "@opencode/schema/model"
import { Effect } from "effect"
import { PromptDefaults } from "../session/prompt-defaults.js"
import { PromptOverrides } from "../session/prompt-overrides.js"
import { SessionSystemPrompt } from "../session/system-prompt.js"

const GPT_6_2 = ["gpt-6.2", "gpt-6-2", "gpt-62", "gpt-latest", "gpt-sol-latest", "gpt-terra-latest"]

type ModelMatch = { readonly id: string; readonly name?: string; readonly family?: string }
type Mode = "override" | "append" | "after-first-line"
type Selected = { readonly id: string; readonly text: string }
type Rule = {
  readonly optimize: (model: ModelMatch) => Selected | undefined
  readonly mode: Mode
}

const rules: Array<Rule> = []
export const OpenAIPlugin = make("opencode.prompt.openai", (model) => {
  const id = model.id.toLowerCase()
  if (id.includes("gpt-astra-latest"))
    return { id: "session.system.model.gpt_astra_6_3", text: PromptDefaults.MODEL_PROMPT_GPT_ASTRA_6_3 }
  // Derived from Codex's prompts, where GPT-6.2 Sol and Astra share the same core instructions.
  if (GPT_6_2.some((prefix) => id.includes(prefix)))
    return { id: "session.system.model.gpt_6_2", text: PromptDefaults.MODEL_PROMPT_GPT_6_2 }
  if (!id.includes("gpt")) return undefined
  if (!id.includes("astra")) return { id: "session.system.model.gpt", text: PromptDefaults.MODEL_PROMPT_GPT }
  const match = id.match(/gpt-(\d)(?:[.-]?(\d+))?-astra\b/)
  if (!match) return { id: "session.system.model.gpt_astra", text: PromptDefaults.MODEL_PROMPT_GPT_ASTRA }
  const major = Number(match[1])
  const minor = Number(match[2] ?? 0)
  return major > 6 || (major === 6 && minor >= 3)
    ? { id: "session.system.model.gpt_astra_6_3", text: PromptDefaults.MODEL_PROMPT_GPT_ASTRA_6_3 }
    : { id: "session.system.model.gpt_astra", text: PromptDefaults.MODEL_PROMPT_GPT_ASTRA }
})

export const AnthropicPlugin = make(
  "opencode.prompt.anthropic",
  (model) => {
    const id = model.id.toLowerCase()
    if (!id.includes("claude")) return undefined
    return { id: "session.system.model.anthropic", text: PromptDefaults.MODEL_PROMPT_ANTHROPIC }
  },
  "append",
)

export const ArceePlugin = make("opencode.prompt.arcee", (model) =>
  model.id.toLowerCase().includes("trinity")
    ? { id: "session.system.model.trinity", text: PromptDefaults.MODEL_PROMPT_TRINITY }
    : undefined,
)
export const MetaPlugin = make("opencode.prompt.meta", [
  {
    optimize: (model) =>
      model.id.toLowerCase().includes("muse-ember")
        ? { id: "session.system.model.meta_ember", text: PromptDefaults.MODEL_PROMPT_META_EMBER }
        : undefined,
    mode: "after-first-line",
  },
  {
    optimize: (model) =>
      model.id.toLowerCase().includes("muse") ? { id: "session.system.model.meta", text: PromptDefaults.MODEL_PROMPT_META } : undefined,
    mode: "append",
  },
])
export const KimiPlugin = make(
  "opencode.prompt.kimi",
  (model) => {
    // models.dev families are kimi, kimi-code, kimi-pro and kimi-free. Some Kimi ids (k3, k3.1-pro, nw-large) carry
    // no "kimi", while a model outside the family can (kimiko). A catalogued model is decided by its family alone;
    // the id or name only covers models without one, such as custom providers.
    const family = model.family?.toLowerCase()
    if (family)
      return family.startsWith("kimi") ? { id: "session.system.model.kimi", text: PromptDefaults.MODEL_PROMPT_KIMI } : undefined
    return `${model.id} ${model.name ?? ""}`.toLowerCase().includes("kimi")
      ? { id: "session.system.model.kimi", text: PromptDefaults.MODEL_PROMPT_KIMI }
      : undefined
  },
  "append",
)

export const Plugins = [OpenAIPlugin, AnthropicPlugin, ArceePlugin, MetaPlugin, KimiPlugin] as const

function combine(text: string, rendered: string, mode: Mode) {
  if (mode === "override") return rendered
  if (mode === "append") return `${text}\n\n${rendered}`
  const newline = text.indexOf("\n")
  if (newline === -1) return `${text}\n\n${rendered}`
  const head = text.slice(0, newline)
  const tail = text.slice(newline + 1).replace(/^\n+/, "")
  if (!tail) return `${head}\n\n${rendered}`
  return `${head}\n\n${rendered.trimEnd()}\n\n${tail}`
}

function applyRules(base: string, model: ModelMatch, toolNames: readonly string[], list: readonly Rule[]) {
  return list.reduce((text, rule) => {
    const selected = rule.optimize(model)
    if (!selected) return text
    const template = PromptOverrides.effectiveText(selected.id, selected.text)
    return combine(text, SessionSystemPrompt.render(template, [...toolNames]), rule.mode)
  }, base)
}

/** Pure single-source-of-truth prompt transform matching the registered `make()` plugins above. */
export function apply(base: string, model: ModelMatch, toolNames: readonly string[]): string {
  return applyRules(base, model, toolNames, rules)
}

const models = new WeakMap<SessionHooks["context"], Model.Info>()

export const resolveModel = (ctx: Context, event: SessionHooks["context"]) =>
  Effect.gen(function* () {
    const cached = models.get(event)
    if (cached?.providerID === event.model.providerID && cached.id === event.model.id) return cached
    const model: Model.Info =
      (yield* ctx.model.list()).data.find(
        (model) => model.providerID === event.model.providerID && model.id === event.model.id,
      ) ?? Model.Info.default(event.model.providerID, event.model.id)
    models.set(event, model)
    return model
  })

function make(id: string, input: readonly Rule[] | Rule["optimize"], mode: Mode = "override") {
  const pluginRules = typeof input === "function" ? [{ optimize: input, mode }] : input
  rules.push(...pluginRules)
  return define({
    id,
    effect: Effect.fn(`OptimizePlugin.${id}`)(function* (ctx) {
      const hook = (event: SessionHooks["context"]) =>
        Effect.gen(function* () {
          const model = yield* resolveModel(ctx, event)
          if (!pluginRules.some((rule) => rule.optimize(model))) return
          if ((yield* ctx.agent.get({ agentID: event.agent })).data.system) return
          const system = event.system[0]
          if (!system) return
          // Explicit caller-supplied generate system keeps priority over model-family prompt rules.
          if (system.metadata?.source === SessionSystemPrompt.EXPLICIT_SYSTEM_SOURCE) return
          const text = applyRules(system.text, model, Object.keys(event.tools), pluginRules)
          event.system[0] = { ...system, text }
        }).pipe(Effect.catch(() => Effect.void))
      yield* ctx.session.hook("context", hook)
      yield* ctx.session.hook("compaction", hook)
      yield* ctx.session.hook("generate", hook)
    }),
  })
}
