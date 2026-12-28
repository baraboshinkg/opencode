import { expect, test } from "bun:test"
import { SessionSystemPrompt } from "@opencode/core/session/system-prompt"

test("renders the default system prompt instructions", () => {
  const prompt = SessionSystemPrompt.make(["edit", "read", "shell"])
  expect(prompt).not.toContain("${OPENCODE_TOOL_GUIDANCE}")
  expect(prompt).toContain("Используйте инструмент edit для точечных изменений существующих текстовых файлов")
  expect(prompt).not.toContain("инструмент `question` вместо вопроса")
})

test("renders question guidance only when the question tool is available", () => {
  const withQuestion = SessionSystemPrompt.make(["execute", "question"])
  expect(withQuestion).not.toContain("${OPENCODE_TOOL_GUIDANCE}")
  expect(withQuestion).toContain("используйте инструмент `question` вместо вопроса обычным текстом")
  expect(withQuestion).toContain("включая конец хода")

  const withoutQuestion = SessionSystemPrompt.make(["execute", "subagent"])
  expect(withoutQuestion).not.toContain("${OPENCODE_TOOL_GUIDANCE}")
  expect(withoutQuestion).not.toContain("инструмент `question`")
})
