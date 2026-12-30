export * as PlanPlugin from "./plan.js"

import { ToolFailure } from "@opencode/ai/effect"
import { define } from "@opencode/plugin/effect/plugin"
import { Agent } from "@opencode/schema/agent"
import { Global } from "@opencode/util/global"
import { Effect } from "effect"
import path from "path"
import { Permission } from "../permission.js"
import { PromptDefaults } from "../session/prompt-defaults.js"
import { PromptOverrides } from "../session/prompt-overrides.js"

const plan = Agent.ID.make("plan")

const selected = (directory: string) =>
  PromptOverrides.renderTemplate(PromptDefaults.PLAN_SELECTED_TEMPLATE, { directory })

const unselected = PromptDefaults.PLAN_UNSELECTED

export const Plugin = define({
  id: "opencode.plan",
  effect: Effect.fn(function* (ctx) {
    const global = yield* Global.Service
    const directory = path.join(global.home, ".opencode", "plan")
    yield* ctx.agent.transform((editor) => {
      editor.update(plan, (item) => {
        item.name = Agent.Name.make("Plan")
        item.description = PromptDefaults.AGENT_PLAN_DESCRIPTION
        item.mode = "primary"
        item.instructions = { selected: selected(directory), unselected }
        item.permissions.push({ action: "question", resource: "*", effect: "allow" })
        item.permissions.push({ action: "edit", resource: "*", effect: "deny" })
        item.permissions.push({ action: "edit", resource: path.join(directory, "*"), effect: "allow" })
      })
    })

    yield* ctx.tool.hook("execute.after", (event) => {
      if (event.agent !== plan) return Effect.void
      if (event.status !== "error") return Effect.void
      if (event.tool !== "edit" && event.tool !== "write" && event.tool !== "patch") return Effect.void
      if (!(event.error.error instanceof Permission.BlockedError)) return Effect.void
      event.error = new ToolFailure({
        message: `Нельзя использовать ${event.tool} для изменения файлов вне каталога Plan: ${directory}`,
      })
      return Effect.void
    })
  }),
})
