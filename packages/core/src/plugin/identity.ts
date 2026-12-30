export * as IdentityPlugin from "./identity.js"

import { SystemPart } from "@opencode/ai/effect"
import { define } from "@opencode/plugin/effect/plugin"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { Model } from "@opencode/schema/model"
import { Effect } from "effect"
import { PromptDefaults } from "../session/prompt-defaults.js"
import { PromptOverrides } from "../session/prompt-overrides.js"
import { OptimizePlugin } from "./optimize.js"

export function identity(model: { readonly name: string; readonly ref: Model.Ref }) {
  const template = PromptOverrides.effectiveText("session.system.model_identity", PromptDefaults.MODEL_IDENTITY_TEMPLATE)
  return PromptOverrides.renderTemplate(template, {
    name: model.name,
    providerID: model.ref.providerID,
    id: model.ref.id,
  })
}

export const Plugin = define({
  id: "opencode.prompt.identity",
  effect: Effect.fn("IdentityPlugin")(function* (ctx) {
    const hook = (event: SessionHooks["context"]) =>
      Effect.gen(function* () {
        const model = yield* OptimizePlugin.resolveModel(ctx, event)
        event.system.splice(1, 0, SystemPart.make(identity({ name: model.name, ref: event.model })))
      }).pipe(Effect.catch(() => Effect.void))
    yield* ctx.session.hook("context", hook)
    yield* ctx.session.hook("compaction", hook)
    yield* ctx.session.hook("generate", hook)
  }),
})
