export * as SessionSearchTools from "./session-search.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Session } from "@opencode/schema/session"
import type { Tool } from "@opencode/schema/tool"
import { Effect, Schema } from "effect"
import { Flag } from "../../flag.js"
import { SessionMessage } from "../../session/message.js"
import { SessionSearch } from "../../session/search.js"
import { SessionStored } from "../../session/stored.js"

export const SearchInput = Schema.Struct({
  query: Schema.optionalKey(Schema.String).annotate({
    description: "Ключевые слова, имена, числа или фразы. Опустите, чтобы перечислить сессии.",
  }),
  scope: Schema.optionalKey(Schema.Literals(["project", "all"])).annotate({
    description: 'Какие сессии охватить: "project" (по умолчанию) — этот проект, "all" — все проекты.',
  }),
  sessionID: Schema.optionalKey(Session.ID).annotate({
    description: "Искать только внутри этой сессии в любом проекте.",
  }),
  directory: Schema.optionalKey(Schema.String).annotate({
    description: "Только сессии в этом каталоге или его подкаталогах.",
  }),
  subagents: Schema.optionalKey(Schema.Boolean).annotate({
    description: "При перечислении включать сессии субагентов (по умолчанию false). Поиск включает их по умолчанию.",
  }),
  limit: Schema.optionalKey(Schema.Int).annotate({
    description: "Максимум сессий. По умолчанию 5 при поиске (максимум 20) и 20 при перечислении (максимум 100).",
  }),
  offset: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))).annotate({
    description: "При перечислении пропустить столько сессий.",
  }),
})

export const ReadInput = Schema.Struct({
  sessionID: Session.ID.annotate({ description: "Сессия для чтения." }),
  messageID: Schema.optionalKey(SessionMessage.ID).annotate({
    description:
      "Опорное сообщение из session.search или курсора. Опустите, чтобы начать с самого нового или старого сообщения.",
  }),
  direction: Schema.optionalKey(Schema.Literals(["around", "before", "after"])).annotate({
    description:
      'Какие сообщения читать относительно опорного (по умолчанию "around"). Без messageID "around" и "before" читают самые новые сообщения, а "after" — самые старые.',
  }),
  limit: Schema.optionalKey(Schema.Int).annotate({
    description: "Количество сообщений. По умолчанию 7, максимум 50.",
  }),
  full: Schema.optionalKey(Schema.Boolean).annotate({
    description:
      "Показать полный вход, вывод и ошибку каждого вызова инструмента и включить системные сообщения. По умолчанию false.",
  }),
  ref: Schema.optionalKey(SessionStored.Ref).annotate({
    description:
      "Ссылка на оригинальный материал из блока <compaction-materials> этой сессии (media:<hash>). Возвращает исходные байты без преобразования. Читать можно только материал собственной сессии; ссылка другой сессии отклоняется.",
  }),
})

export const Plugin = {
  id: "opencode.tool.session-search",
  effect: Effect.fn("SessionSearchTools.Plugin")(function* (ctx: Context) {
    const search = yield* SessionSearch.Service
    const flags = yield* Flag.Service
    const enabled = () => flags.current().sqlite_fts.enabled
    const failure = (error: { readonly message: string }) =>
      error instanceof ToolFailure ? error : new ToolFailure({ message: error.message, error })

    yield* ctx.tool
      .transform((editor) => {
        if (!enabled()) return
        editor.add({
          name: "search",
          description:
            'Находит прошлые сессии пользователя: в этом проекте, если scope не равен "all". С query: полнотекстовый поиск по заголовкам сессий, сообщениям пользователя и ассистента и сводкам сжатия. Совпадение по любому слову запроса; результаты ранжируются так, что сообщения с большим числом более редких слов идут выше; поддерживаются "точная фраза", префикс*, AND, OR, NOT. Возвращает лучшие сессии с до 3 фрагментами и messageID каждый. Без query: перечисляет сессии, недавно обновлённые первыми. В обоих случаях можно фильтровать по directory. Продолжайте через opencode.session.read({ sessionID, messageID }).',
          input: SearchInput,
          output: SessionSearch.SearchOutput,
          options: { namespace: "opencode.session", codemode: { idempotent: true } },
          execute: (input) =>
            search.search({ ...input, projectID: input.scope === "all" ? undefined : ctx.location.project.id }).pipe(
              Effect.map((output) => ({ output })),
              Effect.mapError(failure),
            ),
        })
        editor.add({
          name: "read",
          description:
            'Читает сообщения одной сессии, включая историю до сжатия. С messageID из opencode.session.search возвращает сообщения вокруг него; direction "before" или "after" читает только одну сторону. Без messageID читает самые новые сообщения, а с direction "after" — самые старые. Вызовы инструментов в calls — однострочные сводки, если full не true. Для продолжения передайте older как messageID с direction "before" или newer с direction "after"; страницы не повторяются. Для оригинала пользовательского сообщения передайте его messageID: полный текст возвращается в text, а метаданные files содержат ссылку media:<hash>. Для получения исходных байт изображения или вложения по ссылке из <compaction-materials> передайте ref: "media:<hash>" в этой же сессии; материалы другой сессии не выдаются.',
          input: ReadInput,
          output: SessionSearch.ReadOutput,
          options: { namespace: "opencode.session", codemode: { idempotent: true } },
          execute: (input, context) => {
            const ref = input.ref
            return ref === undefined
              ? search.read(input).pipe(
                  Effect.map((output) => ({ output })),
                  Effect.mapError(failure),
                )
              : Effect.gen(function* () {
                  if (input.sessionID !== context.sessionID)
                    return yield* new ToolFailure({
                      message: `Оригинальный материал ${ref} недоступен: он принадлежит другой сессии.`,
                    })
                  const original = yield* search.readOriginal({ sessionID: input.sessionID, ref })
                  const media = original.output.media
                  if (media === undefined)
                    return yield* new ToolFailure({ message: `Оригинальный материал ${ref} недоступен.` })
                  const content: ReadonlyArray<Tool.Content> = [
                    { type: "text", text: JSON.stringify(original.output) },
                    {
                      type: "file",
                      uri: `data:${media.mime};base64,${original.data}`,
                      mime: media.mime,
                      ...(media.name === undefined ? {} : { name: media.name }),
                    },
                  ]
                  return { output: original.output, content }
                }).pipe(Effect.mapError(failure))
          },
        })
      })
      .pipe(Effect.orDie)
  }),
}
