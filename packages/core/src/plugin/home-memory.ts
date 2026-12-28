export * as HomeMemoryPlugin from "./home-memory.js"

import { define, type Context } from "@opencode/plugin/effect/plugin"
import { AbsolutePath } from "@opencode/schema/schema"
import { SessionID } from "@opencode/schema/session-id"
import type { SessionMessage } from "@opencode/schema/session-message"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { Cause, Clock, DateTime, Effect, Option, Schema, Semaphore } from "effect"
import path from "path"
import { Environment } from "../environment/index.js"
import { Flag } from "../flag.js"
import { Reference } from "../reference.js"

const STATE = "state/global"
const DAY = 24 * 60 * 60 * 1000
const MESSAGE_LIMIT = 4_000
const MESSAGE_HEAD_LIMIT = 1_500
const MESSAGE_TAIL_LIMIT = 2_500
const SESSION_LIMIT = 40_000
const TOTAL_LIMIT = 200_000
export const MAINTENANCE_METADATA_KEY = "homeMemoryMaintenance"

const State = Schema.Struct({
  session: Schema.optional(SessionID),
  pending: Schema.optional(SessionID),
  last: Schema.Finite,
})
const decodeState = Schema.decodeUnknownOption(State)

// Serializes maintenance across concurrently active locations sharing one personal workspace. Plugin setup
// must not take this lock: a tick holding it prompts the home location, whose activation would wait on it.
const locks = new Map<string, Semaphore.Semaphore>()
const lockFor = (directory: string) => {
  const current = locks.get(directory)
  if (current) return current
  const created = Semaphore.makeUnsafe(1)
  locks.set(directory, created)
  return created
}

const description = (directory: string, skills: string) =>
  [
    "Ваше личное рабочее пространство для помощи пользователю во всех проектах и сессиях. Оно сохраняется между разговорами, и ничего из него не загружается автоматически, поэтому заглянуйте сюда перед тем, как спрашивать пользователя о том, что он мог уже говорить, и перед тем, как повторять работу.",
    `- ${path.join(directory, "memory")}: то, что вы знаете о пользователе и хотите запомнить: предпочтения, люди, аккаунты, решения, исправления от пользователя. Заметки только об одном проекте кладите в папку проекта ${path.join(directory, "memory", "projects", "<name>")}, названную по проекту. Правила для всех участников должны быть в собственном AGENTS.md проекта.`,
    `- ${path.join(directory, "docs")}: документы, которые вы пишете или ведёте для пользователя.`,
    `- ${path.join(directory, "scripts")}: переиспользуемые скрипты для повторяющихся задач.`,
    `- ${skills}: навыки для повторяющихся процессов пользователя, по одному ${path.join(skills, "<name>", "SKILL.md")} в стандартном формате SKILL.md. Они автоматически загружаются как доступные навыки во всех сессиях.`,
    "Читайте, пишите, реорганизуйте и удаляйте что угодно в нём, когда это помогает. Держите файлы небольшими и хорошо названными, чтобы grep их находил. Не используйте его для временных черновиков.",
  ].join("\n")

const maintenance = (
  directory: string,
  skills: string,
  transcripts: string,
) => `Ежедневное обслуживание вашего личного рабочего пространства. Никто не наблюдает; не задавайте вопросов.

Ваше личное рабочее пространство — ${directory}, с папками memory/ (включая memory/projects/<name>/ для заметок только об одном проекте), docs/ и scripts/, а также навыками, которые вы написали для пользователя, в ${skills}, по одному на <name>/SKILL.md, которые загружаются автоматически. Ниже — разговоры пользователя с прошлого запуска (только текст пользователя и ассистента, длинные сообщения усечены).

1. Заберите всё, что стоит запомнить и ещё не сохранено: предпочтения, факты о пользователе и людях и вещах в его жизни, решения, исправления, повторяющиеся задачи. Детали только об одном проекте кладите в memory/projects/<name>/, папку, названную по проекту; каталог каждого разговора показывает, из какого он проекта. Пропускайте разовые детали и уже сохранённое.
2. Обновите изменившееся и удалите устаревшее или неверное.
3. Реорганизуйте: объедините дубликаты, разделите слишком большие файлы, переименуйте неясные файлы, поддерживайте структуру удобной для grep.
4. Поддерживайте навыки точными и рабочими: исправляйте изменившиеся шаги, пути и команды, превращайте повторяющиеся процессы в навыки.

Работайте только внутри ${directory} и ${skills}. Завершите кратким обзором того, что вы добавили, изменили и удалили.

<conversations>
${transcripts}
</conversations>`

export const Plugin = define({
  id: "opencode.home-memory",
  effect: Effect.fn("HomeMemoryPlugin")(function* (ctx) {
    if (!(yield* Flag.enabled("home_memory"))) return
    const environment = yield* Effect.serviceOption(Environment.Service)
    if (Option.isSome(environment) && !environment.value.local) return
    const global = yield* Global.Service
    const fs = yield* FSUtil.Service
    const directory = path.join(global.data, "files")
    const skills = path.join(global.config, "skills")

    yield* Effect.forEach(
      [
        path.join(directory, "memory"),
        path.join(directory, "memory", "projects"),
        path.join(directory, "docs"),
        path.join(directory, "scripts"),
        skills,
      ],
      (target) => fs.ensureDir(target),
      { discard: true },
    ).pipe(Effect.catchCause((cause) => Effect.logWarning("failed to prepare files workspace folders", { cause })))

    yield* ctx.reference.transform((editor) => {
      editor.add(
        "files",
        Reference.LocalSource.make({
          type: "local",
          path: AbsolutePath.make(directory),
          description: description(directory, skills),
        }),
      )
    })

    // Locations unload when idle, so this runs at most daily while any local location is active.
    const tick = runMaintenance({
      storage: ctx.storage,
      session: ctx.session,
      directory,
      skills,
      home: AbsolutePath.make(global.home),
      lock: lockFor(directory),
    }).pipe(
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterrupts(cause),
        (cause) => Effect.logWarning("memory maintenance failed", { cause }),
      ),
    )

    yield* tick.pipe(Effect.andThen(Effect.sleep("1 hour")), Effect.forever, Effect.forkScoped)
  }),
})

function transcript(title: string, directory: string, messages: readonly SessionMessage.Info[]) {
  const lines = messages.flatMap((message) => {
    if (message.type === "user") return [`user: ${cut(message.text)}`]
    if (message.type !== "assistant") return []
    const text = message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("")
    return text.length === 0 ? [] : [`assistant: ${cut(text)}`]
  })
  if (!lines.some((line) => line.startsWith("user: "))) return ""
  const body = lines.join("\n")
  return `<conversation title="${title.replaceAll('"', "'")}" directory="${directory.replaceAll('"', "'")}">\n${body.length > SESSION_LIMIT ? body.slice(-SESSION_LIMIT) : body}\n</conversation>`
}

export type MaintenanceStorage = Pick<Context["storage"], "get" | "set">
export type MaintenanceSession = Pick<Context["session"], "list" | "context" | "get" | "create" | "update" | "prompt">

export function runMaintenance(deps: {
  readonly storage: MaintenanceStorage
  readonly session: MaintenanceSession
  readonly directory: string
  readonly skills: string
  readonly home: AbsolutePath
  readonly lock?: Semaphore.Semaphore
}) {
  const prepareMaintenanceSession = Effect.fnUntraced(function* (pending: SessionID | undefined) {
    if (pending) {
      const found = yield* deps.session.get({ sessionID: pending }).pipe(Effect.option)
      if (Option.isSome(found)) {
        if (!found.value.time.archived) yield* deps.session.update({ sessionID: pending, archived: true })
        return found.value.id
      }
    }
    const created = yield* deps.session.create({
      title: "Memory maintenance",
      location: { directory: deps.home },
      metadata: { [MAINTENANCE_METADATA_KEY]: true },
    })
    yield* deps.session.update({ sessionID: created.id, archived: true })
    return created.id
  })

  const collect = Effect.fnUntraced(function* (since: number, exclude: SessionID | undefined) {
    const page = yield* deps.session.list({
      parentID: null,
      order: "desc",
      limit: 100,
    })
    const recent = page.data.filter(
      (session) =>
        session.id !== exclude &&
        !isMaintenanceSession(session.metadata) &&
        DateTime.toEpochMillis(session.time.updated) > since,
    )
    const sections = yield* Effect.forEach(recent, (session) =>
      deps.session.context({ sessionID: session.id }).pipe(
        Effect.map((messages) => transcript(session.title ?? session.id, session.location.directory, messages)),
        Effect.orElseSucceed(() => ""),
      ),
    )
    return sections
      .filter((section) => section.length > 0)
      .reduce((all, section) => (all.length + section.length > TOTAL_LIMIT ? all : `${all}${section}\n\n`), "")
      .trim()
  })

  const body = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    const state = decodeState(yield* deps.storage.get(STATE)).pipe(Option.getOrUndefined)
    // The first run only marks where to start, since there's nothing to maintain yet.
    if (!state) return yield* deps.storage.set(STATE, { last: now })
    if (now - state.last < DAY) return
    const transcripts = yield* collect(state.last, state.session)
    if (transcripts.length === 0) return yield* deps.storage.set(STATE, { ...state, last: now })
    const session = yield* prepareMaintenanceSession(state.pending)
    // Remember an unprompted session without advancing `last` so repeated prompt failures don't orphan sessions.
    if (state.pending !== session) {
      yield* deps.storage.set(STATE, { ...state, pending: session })
    }
    yield* deps.session.prompt({
      sessionID: session,
      text: maintenance(deps.directory, deps.skills, transcripts),
      delivery: "queue",
    })
    // Commit the watermark and clear pending only after the prompt is accepted.
    yield* deps.storage.set(STATE, { session, last: now })
  })

  return deps.lock ? deps.lock.withPermit(body) : body
}

export function isMaintenanceSession(metadata: Readonly<Record<string, unknown>> | undefined): boolean {
  return metadata?.[MAINTENANCE_METADATA_KEY] === true
}

export function cut(text: string) {
  if (text.length <= MESSAGE_LIMIT) return text
  return `${text.slice(0, MESSAGE_HEAD_LIMIT)}\n[cut]\n${text.slice(-MESSAGE_TAIL_LIMIT)}`
}
