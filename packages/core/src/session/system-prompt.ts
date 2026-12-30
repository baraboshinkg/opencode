export * as SessionSystemPrompt from "./system-prompt.js"

import { PromptDefaults } from "./prompt-defaults.js"
import { PromptOverrides } from "./prompt-overrides.js"

export const PARALLEL_TOOLS_LINE = PromptDefaults.SYSTEM_PARALLEL_TOOLS_LINE

export const CODEMODE_PARALLEL_LINE = PromptDefaults.SYSTEM_CODEMODE_PARALLEL_LINE

/** Marks a caller-supplied generate system part so model prompt policies leave it untouched. */
export const EXPLICIT_SYSTEM_SOURCE = "explicit-user-system" as const

export function make(tools: string[]) {
  return render(PromptOverrides.effectiveText("session.system.base", PromptDefaults.SYSTEM_BASE_PROMPT), tools)
}

export function render(prompt: string, tools: string[]) {
  const instructions: string[] = []
  const guidance = PromptOverrides.overrideText("session.system.tool-guidance")
  if (guidance !== undefined) {
    instructions.push(guidance)
  } else {
    if (tools.includes("shell")) instructions.push(...PromptDefaults.SYSTEM_TOOL_GUIDANCE_SHELL)
    if (tools.includes("write")) instructions.push(PromptDefaults.SYSTEM_TOOL_GUIDANCE_WRITE)
    if (tools.includes("edit")) instructions.push(PromptDefaults.SYSTEM_TOOL_GUIDANCE_EDIT)
    if (tools.includes("question")) instructions.push(PromptDefaults.SYSTEM_TOOL_GUIDANCE_QUESTION)
  }
  let text = prompt.replace("${OPENCODE_TOOL_GUIDANCE}", () => instructions.join("\n"))
  const parallel = PromptOverrides.effectiveText("session.system.parallel-tools", PARALLEL_TOOLS_LINE)
  if (parallel !== PARALLEL_TOOLS_LINE) text = text.replaceAll(PARALLEL_TOOLS_LINE, () => parallel)
  return text
}
