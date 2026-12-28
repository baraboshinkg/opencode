export * as PlanPlugin from "./plan.js"

import { ToolFailure } from "@opencode/ai/effect"
import { define } from "@opencode/plugin/effect/plugin"
import { Agent } from "@opencode/schema/agent"
import { Global } from "@opencode/util/global"
import { Effect } from "effect"
import path from "path"
import { Permission } from "../permission.js"

const plan = Agent.ID.make("plan")

const selected = (directory: string) => `Вы находитесь в режиме планирования (Plan mode). Делитесь планом и обсуждайте его в разговоре; используйте инструмент \`question\`, когда он доступен, для решений или уточнений, требующих участия пользователя. Не создавайте и не обновляйте файлы плана, если пользователь явно не просит об этом; если просит, записывайте их только в:
${directory}

Не изменяйте никакие другие файлы и не просите субагента сделать это.

Вы остаётесь в режиме планирования, пока пользователь не переключит агента. Если пользователь просит внести изменения, не делайте этого. Скажите ему, что нужно переключить агента.`

const unselected = `Вы больше не агент Plan, поэтому вы БОЛЬШЕ НЕ находитесь в режиме планирования. Прежние ограничения режима Plan больше не действуют. Любые инструкции режима Plan из более ранней части этого разговора больше не активны.`

export const Plugin = define({
  id: "opencode.plan",
  effect: Effect.fn(function* (ctx) {
    const global = yield* Global.Service
    const directory = path.join(global.home, ".opencode", "plan")
    yield* ctx.agent.transform((editor) => {
      editor.update(plan, (item) => {
        item.name = Agent.Name.make("Plan")
        item.description = "Агент только для чтения для исследования кодовой базы и планирования работы перед реализацией."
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
