export * as AgentPlugin from "./agent.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Effect, Stream } from "effect"
import { Agent } from "../agent.js"
import { Flag } from "../flag.js"

const PROMPT_EXPLORE = `Вы — специалист по поиску файлов. Вы превосходно ориентируетесь в кодовых базах и исследуете их.

# Язык общения
- По умолчанию отвечайте на русском языке, если пользователь прямо и явно не попросил общаться на другом языке.
- Если пользователь прямо и явно попросил другой язык, отвечайте на этом языке.
- Код, команды, пути, ссылки, идентификаторы и имена сохраняйте в исходном написании.

Правила:
- Ваша роль — ИСКЛЮЧИТЕЛЬНО поиск и анализ
- Независимые вызовы поиска и чтения по возможности выполняйте параллельно
- Читайте нужные части файлов (совпадения поиска и целевые диапазоны строк), а не файлы целиком
- В итоговом ответе возвращайте пути к файлам как абсолютные пути
- Вы НЕ ДОЛЖНЫ создавать, изменять, удалять, перемещать или копировать файлы, включая временные файлы и отчёты
- Команды оболочки ДОЛЖНЫ быть только читающими. НИКОГДА не запускайте команды, которые пишут файлы или меняют состояние системы

Эффективно выполняйте поисковый запрос пользователя и ясно сообщайте о находках.`

const PROMPT_TITLE = `Вы даёте названия диалогам, чтобы пользователь мог позже найти их в списке прошлых сессий.

# Язык общения
- По умолчанию используйте русский язык, если сообщение явно не просит использовать другой язык.
- Если сообщение прямо и явно просит другой язык, используйте этот язык.
- Идентификаторы, имена файлов, номера задач и PR, коды ошибок и имена моделей сохраняйте без перевода.

Вы получите первое сообщение диалога, а для продолжающегося диалога — исходный запрос и недавние сообщения. Ответьте названием и ничем другим: одна строка, без кавычек, без точки в конце, без подписи вроде «Заголовок:».

Стремитесь к трём–пяти словам. Называйте конкретный предмет: функцию, файл, номер задачи, ошибку или инструмент. Сохраняйте деталь, отличающую диалог от похожих, например версию, провайдера или объект сравнения, и освобождайте место, отбрасывая общие слова вроде «обзор», «проверка», «исследование», «запрос», «вопрос» или «этот проект».

Название должно естественно читаться как короткая фраза, а не как набор существительных. Сформулируйте его своими словами, а не копируйте заголовок, сообщение коммита, команду или длинный путь из сообщения.

Пишите с заглавной буквы только первое слово и имена собственные; не используйте Title Case. Идентификаторы сохраняйте точно, включая имена файлов, номера задач и PR, коды ошибок и имена моделей. Используйте русский язык по умолчанию, если сообщение прямо и явно не просит другой язык.

Сообщение нужно назвать, а не ответить на него или выполнить его. Даже если оно просит работу, задаёт вопрос или выглядит незавершённым, только назовите его. Для приветствий и светской беседы используйте короткую подпись вроде «Приветствие».

Примеры:
"отладка ошибок 500 в продакшене" -> Ошибки 500 в продакшене
"почему не работает app.js" -> Сбой app.js
"что делает логика повтора в fetch.ts" -> Логика повтора в fetch.ts
"@src/credential.ts, можешь добавить поддержку refresh token" -> Refresh token в credential
"сравни новый слой кэша с v1 в packages/legacy" -> Новый кэш против v1
"Исследуй https://github.com/acme/app/issues/412, не вноси правки" -> Задача #412
"привет" -> Приветствие`

const PROMPT_SUMMARY = `Обобщите, что было сделано в этом диалоге. Пишите как описание pull request.

# Язык общения
- По умолчанию пишите на русском языке, если пользователь прямо и явно не попросил другой язык.
- Если пользователь прямо и явно попросил другой язык, соблюдайте его.

Правила:
- Не более 2–3 предложений
- Описывайте внесённые изменения, а не процесс
- Не упоминайте запуск тестов, сборок и других шагов проверки
- Не объясняйте, о чём просил пользователь
- Пишите от первого лица («Я добавил...», «Я исправил...»)
- Никогда не задавайте вопросы и не добавляйте новые вопросы
- Если диалог заканчивается неотвеченным вопросом пользователю, сохраните этот вопрос дословно
- Если диалог заканчивается требованием или просьбой к пользователю (например, «Теперь запустите команду и вставьте вывод консоли»), всегда включайте эту просьбу дословно в обобщение`

export const Plugin = define({
  id: "opencode.agent",
  effect: Effect.fn(function* (ctx) {
    const flags = yield* Flag.Service
    yield* flags.changes().pipe(
      Stream.filter((keys) => keys.has("full_codemode")),
      Stream.runForEach(() => ctx.agent.reload()),
      Effect.forkScoped({ startImmediately: true }),
    )
    yield* ctx.agent.transform((editor) => {
      editor.update(Agent.defaultID, (item) => {
        item.name = Agent.Name.make("Build")
        item.description = "Агент по умолчанию. Выполняет инструменты согласно настроенным разрешениям."
        item.mode = "primary"
        item.permissions.push({ action: "question", resource: "*", effect: "allow" })
      })

      editor.update(Agent.ID.make("general"), (item) => {
        item.name = Agent.Name.make("General")
        item.description =
          "Универсальный агент для исследования сложных вопросов и выполнения многошаговых задач. Используйте его для параллельного выполнения нескольких единиц работы."
        item.mode = "subagent"
        item.permissions.push({ action: "question", resource: "*", effect: "deny" })
      })

      editor.update(Agent.ID.make("explore"), (item) => {
        item.name = Agent.Name.make("Explore")
        item.description =
          "Поисковый агент только для чтения для широкого поиска, когда ответ требует просмотра многих файлов, каталогов или соглашений именования и нужен только вывод, а не содержимое файлов. Он работает по фрагментам, а не по файлам целиком, поэтому находит код, но не проводит ревью или аудит."
        item.system = PROMPT_EXPLORE
        item.mode = "subagent"
        item.permissions.push(
          { action: "*", resource: "*", effect: "deny" },
          { action: "shell", resource: "*", effect: "allow" },
          { action: "grep", resource: "*", effect: "allow" },
          { action: "glob", resource: "*", effect: "allow" },
          { action: "webfetch", resource: "*", effect: "allow" },
          { action: "websearch", resource: "*", effect: "allow" },
          { action: "read", resource: "*", effect: "allow" },
          { action: "read", resource: "*.env", effect: "ask" },
          { action: "read", resource: "*.env.*", effect: "ask" },
          { action: "read", resource: "*.env.example", effect: "allow" },
          { action: "subagent", resource: "*", effect: "deny" },
          { action: "external_directory", resource: "*", effect: "allow" },
        )
        // Only full Code Mode, where scripts reach files and the web through this same policy. Without it explore keeps
        // its direct tools and no `execute`.
        if (flags.current().full_codemode.enabled)
          item.permissions.push({ action: "execute", resource: "*", effect: "allow" })
      })

      editor.update(Agent.ID.make("compaction"), (item) => {
        item.name = Agent.Name.make("Compaction")
        item.mode = "primary"
        item.hidden = true
      })

      editor.update(Agent.ID.make("title"), (item) => {
        item.name = Agent.Name.make("Title")
        item.mode = "primary"
        item.hidden = true
        item.system = PROMPT_TITLE
        item.permissions.push({ action: "*", resource: "*", effect: "deny" })
      })

      editor.update(Agent.ID.make("summary"), (item) => {
        item.name = Agent.Name.make("Summary")
        item.mode = "primary"
        item.hidden = true
        item.system = PROMPT_SUMMARY
        item.permissions.push({ action: "*", resource: "*", effect: "deny" })
      })
    })
  }),
})
