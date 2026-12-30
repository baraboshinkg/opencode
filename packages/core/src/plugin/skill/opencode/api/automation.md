# automation

## GET /api/experimental/automation (experimental)

List automations, oldest first.

Parameters:
- `sessionID?: string` Only automations created by this Session.
- `directory?: string` Only automations in the project that owns this directory.

Returns: `{ data: Automation.Info[] }`

## POST /api/experimental/automation (experimental)

Create an automation that sends a prompt, runs a Code Mode program, or runs a shell command at a time, every interval, or on a cron. Creating an MCP event watch requires the automation_create tool in a local session; a session ID over HTTP is not a watch authorization.

Body:
- `sessionID?: string`
- `directory?: string` Где выполняется, если сессии нет. По умолчанию — домашний каталог пользователя на сервере.
- `name: string` Короткая метка, показываемая в списках.
- `trigger: Automation.Trigger`
- `action: Automation.ActionInput`
- `expires?: string` Когда окончательно останавливается: момент, настенное время в tz или "in 8 hours".
- `timeout?: string` Максимальная длительность запуска только для code и shell, например "10 minutes" (без лимита, если не задана).
- `state?: unknown` Начальное состояние JSON (`input.state` для code-действий). По умолчанию `null`.

Returns: `{ data: Automation.Info }`

## GET /api/experimental/automation/{automationID} (experimental)

Read one automation.

Returns: `{ data: Automation.Info }`

## PATCH /api/experimental/automation/{automationID} (experimental)

Update an automation in place, keeping its id, session, run count, and omitted fields. A new trigger or expires reactivates a done automation (a paused one stays paused), and runs in progress finish with the old settings. Updating an MCP event watch requires the automation_update tool in a local session.

Body:
- `name?: string` Короткая метка, показываемая в списках.
- `trigger?: Automation.Trigger`
- `action?: Automation.ActionInput`
- `expires?: string | false` Когда окончательно останавливается: момент, настенное время в tz, "in 8 hours" или false, чтобы убрать.
- `timeout?: string | false` Максимальная длительность запуска только для code и shell, например "10 minutes", или false, чтобы убрать.
- `state?: unknown` Заменить сохранённое состояние JSON (`input.state` для code-действий). Передайте `null`, чтобы сбросить.

Returns: `{ data: Automation.Info }`

## DELETE /api/experimental/automation/{automationID} (experimental)

Delete an automation.

Returns: nothing

## POST /api/experimental/automation/{automationID}/pause (experimental)

Stop an automation from running until it is resumed.

Returns: `{ data: Automation.Info }`

## POST /api/experimental/automation/{automationID}/resume (experimental)

Resume a paused automation. A missed `at` runs once; repeating timers resume at their next slot. Event watches request replay from their saved cursor.

Returns: `{ data: Automation.Info }`

## POST /api/experimental/automation/{automationID}/run (experimental)

Run an active timer automation once now. Its schedule stays as it was, so it still runs at its next slot. Event automations run only when their event arrives.

Returns: `{ data: Automation.Info }`

## Types

- `Automation.ActionInput`: `Automation.PromptActionInput | Automation.CodeActionInput | Automation.ShellActionInput` Что делает: { type: "prompt", prompt, to? } отправляет промпт; { type: "code", code, args? } запускает Code Mode; { type: "shell", command } запускает фиксированную команду оболочки.
- `Automation.CodeActionInput`: `{ type: "code"; code: string; args?: unknown }`
- `Automation.Info`: `{ id, name, projectID, sessionID, directory, trigger, tz, action, expires, status, nextDueAt, runCount, lastRunAt, lastOutcome, lastOutput, timeout, running, state, time }`
- `Automation.PromptActionInput`: `{ type: "prompt"; prompt: string; to?: Automation.Target }`
- `Automation.ShellActionInput`: `{ type: "shell"; command: string }`
- `Automation.Target`: `{ session: string; subagent?: unknown; model?: unknown } | { subagent: string; session?: unknown; model?: string }`
- `Automation.Trigger`: `Automation.Trigger.At | Automation.Trigger.Every | Automation.Trigger.Cron | Automation.Trigger.Event` Когда запускается: { type: "at", at: "in 20 minutes" | "2026-10-27T09:00" }, { type: "every", every: "1 hour" } или { type: "cron", cron: "0 9 * * 1-5" }, каждый с необязательным tz. Или { type: "event", server, event, args? } для подключённого MCP-сервера, объявившего push-доставку.
- `Automation.Trigger.At`: `{ type: "at"; at: string; tz?: string }`
- `Automation.Trigger.Cron`: `{ type: "cron"; cron: string; tz?: string }`
- `Automation.Trigger.Event`: `{ type: "event"; server: string; event: string; args?: Record<string, unknown> }`
- `Automation.Trigger.Every`: `{ type: "every"; every: string; tz?: string }`
