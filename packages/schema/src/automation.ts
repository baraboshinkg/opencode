export * as Automation from "./automation.js"

import { Duration, Option, Schema } from "effect"
import { Agent } from "./agent.js"
import { ascending } from "./identifier.js"
import { ProjectID } from "./project-id.js"
import { DateTimeUtcFromMillis, NonNegativeInt, optional, statics } from "./schema.js"
import { SessionID } from "./session-id.js"

export const ID = Schema.String.check(Schema.isStartingWith("aut_")).pipe(
  Schema.brand("Automation.ID"),
  Schema.annotate({ identifier: "Automation.ID" }),
  statics((schema) => ({
    create: () => schema.make("aut_" + ascending()),
  })),
)
export type ID = typeof ID.Type

const decodeDuration = Schema.decodeUnknownOption(Schema.DurationFromString)

/** Milliseconds in a duration string, or `None` when it is not one. */
export const durationMillis = (value: string) => decodeDuration(value).pipe(Option.map(Duration.toMillis))

/** A duration such as "90 seconds", "5 minutes" or "2 hours". The service validates it, since clients cannot run a custom check. */
export const DurationString = Schema.String.annotate({
  identifier: "Automation.Duration",
  description: 'Длительность, например "90 seconds", "5 minutes" или "2 hours".',
})
export type DurationString = typeof DurationString.Type

const zone = {
  tz: Schema.String.annotate({
    description: "Часовой пояс в формате IANA. По умолчанию используется настроенный часовой пояс, затем локальный часовой пояс сервера.",
  }).pipe(optional),
}

/** Runs once: at an instant with an offset, a wall-clock time in `tz` such as "2026-10-27T09:00", or "in 10 minutes". */
export const At = Schema.Struct({
  type: Schema.tag("at"),
  at: Schema.String.annotate({
    description: 'Момент со смещением, настенное время в tz, например "2026-10-27T09:00", или "in 10 minutes".',
  }),
  ...zone,
}).annotate({ identifier: "Automation.Trigger.At" })
export interface At extends Schema.Schema.Type<typeof At> {}
export const Every = Schema.Struct({ type: Schema.tag("every"), every: DurationString, ...zone }).annotate({
  identifier: "Automation.Trigger.Every",
})
export interface Every extends Schema.Schema.Type<typeof Every> {}
export const Cron = Schema.Struct({ type: Schema.tag("cron"), cron: Schema.String, ...zone }).annotate({
  identifier: "Automation.Trigger.Cron",
})
export interface Cron extends Schema.Schema.Type<typeof Cron> {}

export const Event = Schema.Struct({
  type: Schema.tag("event"),
  server: Schema.NonEmptyString,
  event: Schema.NonEmptyString,
  args: Schema.Record(Schema.String, Schema.Json).pipe(optional),
}).annotate({ identifier: "Automation.Trigger.Event" })
export interface Event extends Schema.Schema.Type<typeof Event> {}

export const Trigger = Schema.Union([At, Every, Cron, Event]).pipe(
  Schema.toTaggedUnion("type"),
  Schema.annotate({ identifier: "Automation.Trigger" }),
)
export type Trigger = typeof Trigger.Type

/** Declares a variant field absent, so `{ session, subagent }` fails instead of silently dropping one. */
const absent = Schema.optionalKey(Schema.Never)

/** A model written "providerID/modelID", or "providerID/modelID#variant" to include a variant. */
const model = Schema.String.check(Schema.isPattern(/^[^/#]+\/[^#]+(?:#[^#]+)?$/u)).annotate({
  description: 'Модель в формате "providerID/modelID" или "providerID/modelID#variant", чтобы включить вариант.',
})

/** Where a prompt action goes: an existing Session, or a new child of the creating Session with an agent on every run. */
export const Target = Schema.Union([
  Schema.Struct({ session: SessionID, subagent: absent, model: absent }),
  Schema.Struct({ subagent: Agent.ID, session: absent, model: model.pipe(optional) }),
]).annotate({ identifier: "Automation.Target" })
export type Target = typeof Target.Type

/** The child Session a `{ subagent }` run starts, derived from the run so a retry adopts it instead of starting another. */
export const runSessionID = (id: ID, run: number) => SessionID.make(`ses_${id}_${run}`)

/** Whether a Session is a `{ subagent }` run's child, which finishes without reporting to or waking its parent. */
export const isRunSession = (sessionID: SessionID) => sessionID.startsWith("ses_aut_")

export const PromptAction = Schema.Struct({ type: Schema.tag("prompt"), prompt: Schema.String, to: Target }).annotate({
  identifier: "Automation.Action.Prompt",
})
export interface PromptAction extends Schema.Schema.Type<typeof PromptAction> {}

/** Code can hand off one prompt, but cannot choose a Session by id. Reject unknown keys rather than dropping a target. */
export const CodeResult = Schema.Struct({
  state: Schema.Json.pipe(optional),
  done: Schema.Boolean.pipe(optional),
  send: Schema.Struct({
    prompt: Schema.String.check(Schema.isPattern(/\S/)),
    to: Schema.Struct({ subagent: Agent.ID.check(Schema.isPattern(/\S/)), model: model.pipe(optional) }).pipe(optional),
  }).pipe(optional),
}).annotate({ identifier: "Automation.CodeResult" })
export interface CodeResult extends Schema.Schema.Type<typeof CodeResult> {}
// Code Mode represents a program that returns nothing as JSON null.
export const decodeCodeResult = Schema.decodeUnknownResult(Schema.NullOr(CodeResult), { onExcessProperty: "error" })

/**
 * Runs `code` in a confined Code Mode runtime with no model call and no `fetch`. Tools called statically as
 * `tools.<path>(...)` are extracted from the AST and authorized at creation. The program receives
 * `input = { state, now, runs, args, event? }` and returns nothing or a `CodeResult`.
 */
export const CodeAction = Schema.Struct({
  type: Schema.tag("code"),
  code: Schema.String,
  args: Schema.Json.pipe(optional),
}).annotate({ identifier: "Automation.Action.Code" })
export interface CodeAction extends Schema.Schema.Type<typeof CodeAction> {}

const shellFields = { type: Schema.tag("shell"), command: Schema.NonEmptyString }

export const ShellAction = Schema.Struct(shellFields).annotate({ identifier: "Automation.Action.Shell" })
export interface ShellAction extends Schema.Schema.Type<typeof ShellAction> {}

export const Action = Schema.Union([PromptAction, CodeAction, ShellAction]).pipe(
  Schema.toTaggedUnion("type"),
  Schema.annotate({ identifier: "Automation.Action" }),
)
export type Action = typeof Action.Type

export const Status = Schema.Literals(["active", "paused", "done"]).annotate({ identifier: "Automation.Status" })
export type Status = typeof Status.Type

export const Outcome = Schema.Literals(["fired", "late", "skipped", "disabled", "failed", "expired"]).annotate({
  identifier: "Automation.Outcome",
})
export type Outcome = typeof Outcome.Type

export const Info = Schema.Struct({
  id: ID,
  name: Schema.String,
  projectID: ProjectID,
  /** The Session that created it, if any. Deleting that Session does not delete the automation. */
  sessionID: SessionID.pipe(optional),
  directory: Schema.String,
  trigger: Trigger,
  tz: Schema.String,
  action: Action,
  expires: DateTimeUtcFromMillis.pipe(optional),
  status: Status,
  nextDueAt: DateTimeUtcFromMillis.pipe(optional),
  runCount: NonNegativeInt,
  lastRunAt: DateTimeUtcFromMillis.pipe(optional),
  lastOutcome: Outcome.pipe(optional),
  lastOutput: Schema.String.pipe(optional),
  /** A run that takes longer than this is stopped and recorded as failed. */
  timeout: DurationString.pipe(optional),
  /** True while a shell command or code run is in progress on the server that answered. Prompt runs only enqueue. */
  running: Schema.Boolean.pipe(optional),
  state: Schema.Json.pipe(optional),
  time: Schema.Struct({ created: DateTimeUtcFromMillis, updated: DateTimeUtcFromMillis }),
}).annotate({ identifier: "Automation.Info" })
export interface Info extends Schema.Schema.Type<typeof Info> {}

export const PromptActionInput = Schema.Struct({
  type: Schema.tag("prompt"),
  prompt: Schema.String.check(Schema.isMinLength(1)).annotate({
    description: "Сообщение, которое получит целевая сессия, с достаточным контекстом, чтобы действовать по нему без этого разговора.",
  }),
  to: Target.annotateKey({
    description:
      'Куда идёт промпт: { session: "ses_..." } или { subagent: "<agent>", model?: "providerID/modelID" | "providerID/modelID#variant" }, чтобы каждый запуск создавать нового дочернего субагента создающей сессии (model переопределяет модель агента и создающей сессии). По умолчанию — создающая сессия.',
  }).pipe(optional),
}).annotate({ identifier: "Automation.PromptActionInput" })
export interface PromptActionInput extends Schema.Schema.Type<typeof PromptActionInput> {}

export const CodeActionInput = Schema.Struct({
  type: Schema.tag("code"),
  code: Schema.String.check(Schema.isMinLength(1)).annotate({
    description: [
      "JavaScript в Code Mode, выполняемый при каждом срабатывании без модели (лимит вывода 32 КБ).",
      'Вызывайте инструменты статически как tools.<ns>.<tool>(...) или tools["ns-name"].tool(...); каждый авторизуется один раз при создании для запуска без участия пользователя.',
      "Команда оболочки, всё ещё выполняющаяся на момент тайм-аута, останавливается, и вызов выбрасывает исключение; она никогда не переходит в фон.",
      "Получает input = { state, now, runs, args } (а также глобальные переменные): state начинается с null, now — epoch ms, runs считает предыдущие запуски.",
      "Триггеры событий также получают input.event = { id, timestamp, data }; data соответствует payloadSchema типа события.",
      "Верните ничего или { state?, done?, send? }. JSON state сохраняется для следующего запуска; done: true останавливает. lastOutput показывает цель доставки и любые логи.",
      'Возвращайте не более одного send за запуск. { send: { prompt } } управляет создающей сессией; { send: { prompt, to: { subagent, model? } } } запускает разрешённого дочернего субагента, который не отчитывается обратно, где model "providerID/modelID" (или "providerID/modelID#variant") выбирает модель ребёнка. ID сессий не допускаются. Опустите send, чтобы ничего не отправлять. Отклонённый send не фиксирует ни state, ни done.',
      'Пример строки кода: if (runs < 2) return; return { done: true, send: { prompt: "Three checks elapsed. Review the build." } }',
    ].join(" "),
  }),
  args: Schema.Json.annotate({ description: "JSON, передаваемый каждому запуску как input.args." }).pipe(optional),
}).annotate({ identifier: "Automation.CodeActionInput" })
export interface CodeActionInput extends Schema.Schema.Type<typeof CodeActionInput> {}

export const ShellActionInput = Schema.Struct({
  ...shellFields,
  command: shellFields.command.annotate({
    description: "Фиксированная команда оболочки, выполняемая при каждом срабатывании без модели.",
  }),
}).annotate({ identifier: "Automation.ShellActionInput" })
export interface ShellActionInput extends Schema.Schema.Type<typeof ShellActionInput> {}

export const ActionInput = Schema.Union([PromptActionInput, CodeActionInput, ShellActionInput]).pipe(
  Schema.toTaggedUnion("type"),
  Schema.annotate({ identifier: "Automation.ActionInput" }),
)
export type ActionInput = typeof ActionInput.Type

/** An automation as callers describe it: a name, when it runs, what it does, and when it stops. */
export const Request = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1)).annotate({ description: "Короткая метка, показываемая в списках." }),
  trigger: Trigger.annotate({
    description:
      'Когда запускается: { type: "at", at: "in 20 minutes" | "2026-10-27T09:00" }, { type: "every", every: "1 hour" } или { type: "cron", cron: "0 9 * * 1-5" }, каждый с необязательным tz. Или { type: "event", server, event, args? } для подключённого MCP-сервера, объявившего push-доставку.',
  }),
  action: ActionInput.annotate({
    description:
      'Что делает: { type: "prompt", prompt, to? } отправляет промпт; { type: "code", code, args? } запускает Code Mode; { type: "shell", command } запускает фиксированную команду оболочки.',
  }),
  expires: Schema.String.annotate({
    description: 'Когда окончательно останавливается: момент, настенное время в tz или "in 8 hours".',
  }).pipe(optional),
  timeout: Schema.String.annotate({
    description: 'Максимальная длительность запуска только для code и shell, например "10 minutes" (без лимита, если не задана).',
  }).pipe(optional),
  state: Schema.Json.annotate({
    description: "Начальное состояние JSON (`input.state` для code-действий). По умолчанию `null`.",
  }).pipe(optional),
}).annotate({ identifier: "Automation.Request" })
export interface Request extends Schema.Schema.Type<typeof Request> {}

export const CreateInput = Schema.Struct({
  // A creating Session supplies the directory, default recipient, and authority for code or child actions.
  sessionID: SessionID.pipe(optional),
  directory: Schema.String.annotate({
    description: "Где выполняется, если сессии нет. По умолчанию — домашний каталог пользователя на сервере.",
  }).pipe(optional),
  ...Request.fields,
}).annotate({ identifier: "Automation.CreateInput" })
export interface CreateInput extends Schema.Schema.Type<typeof CreateInput> {}

/** Changes to an automation. Fields left out stay as they are. */
export const Update = Schema.Struct({
  name: Request.fields.name.pipe(optional),
  trigger: Request.fields.trigger.pipe(optional),
  action: Request.fields.action.pipe(optional),
  expires: Schema.Union([Schema.String, Schema.Literal(false)])
    .annotate({
      description: 'Когда окончательно останавливается: момент, настенное время в tz, "in 8 hours" или false, чтобы убрать.',
    })
    .pipe(optional),
  timeout: Schema.Union([Schema.String, Schema.Literal(false)])
    .annotate({ description: 'Максимальная длительность запуска только для code и shell, например "10 minutes", или false, чтобы убрать.' })
    .pipe(optional),
  state: Schema.Json.annotate({
    description: "Заменить сохранённое состояние JSON (`input.state` для code-действий). Передайте `null`, чтобы сбросить.",
  }).pipe(optional),
}).annotate({ identifier: "Automation.Update" })
export interface Update extends Schema.Schema.Type<typeof Update> {}

export const UpdateInput = Schema.Struct({ id: ID, ...Update.fields }).annotate({
  identifier: "Automation.UpdateInput",
})
export interface UpdateInput extends Schema.Schema.Type<typeof UpdateInput> {}
