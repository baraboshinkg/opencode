import type { Flag } from "../flag.js"

export const waitOffered = (flags: Flag.Interface) => {
  const state = flags.current()
  return state.full_codemode.enabled && state.codemode_wait.enabled && !state.subagent_join.enabled
}

/**
 * What a tool that just started background work tells the model to do next, kept free of imports so every tool can ask
 * without pulling the session and job services into its module graph.
 */
export const startedHint = (offered: boolean) =>
  offered
    ? "Занимайтесь другими задачами или вызовите `wait`, когда больше нечего делать."
    : "Занимайтесь другими задачами или кратко сообщите пользователю, что вы запустили, и завершите ответ."
