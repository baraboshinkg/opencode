export * as Question from "./question.js"

import { Schema } from "effect"
import { optional } from "./schema.js"

const Option = Schema.Struct({
  label: Schema.String.annotate({ description: "Текст для отображения (1-5 слов, кратко)" }),
  description: Schema.String.annotate({ description: "Пояснение выбора" }),
})

const base = {
  question: Schema.String.annotate({ description: "Полный вопрос" }),
  header: Schema.String.annotate({ description: "Очень короткая метка (не более 30 символов)" }),
  options: Schema.Array(Option).annotate({ description: "Доступные варианты" }),
  multiple: Schema.Boolean.pipe(optional).annotate({ description: "Разрешить выбор нескольких вариантов" }),
}

export const Prompt = Schema.Struct(base).annotate({ identifier: "Question.Prompt" })
export interface Prompt extends Schema.Schema.Type<typeof Prompt> {}

export const Answer = Schema.Array(Schema.String).annotate({ identifier: "Question.Answer" })
export type Answer = typeof Answer.Type
