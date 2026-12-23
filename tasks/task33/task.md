# TASK-33. Native V2 Telegram

Соответствие общему плану — GLOBAL-01.

## Обязательные источники и ограничения

- [Общий план миграции](../../Rune-V2-Migration-Plan-r5.md), [реестр](../../Rune-V2-Migration-Tasks.md), [AGENTS.md](../../AGENTS.md).
- [Старое доработанное дерево OpenCode 1.19.6 taskfix](../../../opencode-desktop-fix-20261123/opencode-1.19.6).
- [Полный список отличий taskfix](../../../../Installers/Software/OpenCode/1.19.6-taskfix-subagent-config/Windows-x64/OpenCode-Desktop-1.19.6-Changes.md). Использовать исходники и материалы, относящиеся к текущей функции; при необходимости обращаться к [архиву V1](../../../opencode-desktop-fix-20261123/source-v1.19.6.tar.gz) и [патчам зависимостей](../../../opencode-desktop-fix-20261123/opencode-1.19.6/patches).
- **Старая версия и все её патчи исключительно на чтение. Менять там ничего нельзя**, в том числе конфигурацию, исходники, архивы, установщики, исходники плагинов; не выполнять сборку в старом дереве и не накладывать патчи поверх него.
- Изменения выполнять только в текущем рабочем репозитории V2. Штатные команды и окружение — [Windows-Build-Guide.md](../../Windows-Build-Guide.md). Изучить относящиеся к этой функции точки входа, зависимости и применимые проектные инструкции. Предварительное состояние исходников в ТЗ — указатели для проверки; уже работающий штатный механизм сохраняется. Испытания через тестовый профиль, mock provider и новые данные; рабочие профиль, сервер, модель, Telegram, чужие процессы не трогать.

## Исходники и материалы

- [../../../AIServer/Monitoring/Projects/telegram-native-timing-20261112/candidate.js](../../../../../AIServer/Monitoring/Projects/telegram-native-timing-20261112/candidate.js)
- [packages/plugin/src/promise/plugin.ts](../../packages/plugin/src/promise/plugin.ts)
- [packages/plugin/src/promise/session.ts](../../packages/plugin/src/promise/session.ts)
- [packages/plugin/src/promise/event.ts](../../packages/plugin/src/promise/event.ts)
- [packages/core/src/session/model-request.ts](../../packages/core/src/session/model-request.ts)
- [packages/schema/src/session-event.ts](../../packages/schema/src/session-event.ts)
- [packages/schema/src/form.ts](../../packages/schema/src/form.ts)
- [packages/schema/src/permission.ts](../../packages/schema/src/permission.ts)

## Техническое задание

**Код:** 5–9 ч плюс 2–4 ч узких проверок. **Зависимости:** ENV-02, CORE events/sync contract (до integration).
**Источник:** [проектный кандидат Telegram](../../../../../AIServer/Monitoring/Projects/telegram-native-timing-20261112/candidate.js) (исторически зафиксированный исходник глобального плагина; рабочую установленную копию для этой задачи не изменять); V2 P/promise/plugin.ts:72–79, P/promise/session.ts:85–110,223–240, P/promise/event.ts:4–10, C/session/model-request.ts:587–616, S/session-event.ts и S/form.ts/permission.ts.
 
1. Определить отдельный V2 entrypoint id+setup, штатное место настроек новой среды и очистку подписок при unload. Не подключать V1 code к V2.
2. Перевести V1 event map на verified V2 event lifecycle: user question/form, permission, error, terminal session result и статистика. Привязать события к exact session/request ID; учитывать sync parent result и background notice, child default filter, late/reconnect duplicate. Сохранить attention delay 1000ms и отмену уведомления, когда вопрос/разрешение решено до отправки.
3. Переиспользовать бизнес-логику formatting, bounded state и native timing. Scope ai-server provider, skip title/inactive sessions, JSON/SSE predicted_ms/rate validate, 1MiB буфер, measured/observed distinction и передача original bytes без задержек/дополнительных запросов. Использовать существующие native V2 HTTP request/response hooks с проверенными semantics; не добавлять второй transport или proxy, пока конкретный пробел штатного механизма не доказан.
4. Настройка fake Telegram и fixture локально с недействительными тестовыми credentials. Не переносить старые токены/чат ID и не посылать реальные сообщения. 
5. Проверить concurrency событий и cleanup; при неполном native transport API сначала зафиксировать точный пробел, только затем предложить минимальную реализацию.

**Приёмка GLOBAL-A:** реальные V2 event fixtures + fake HTTP delivery, один notification на question/permission/error/finish, user answer before timer, авторазрешение, duplicate/reconnect, root/child, exact SSE bytes/timing и отсутствие model request amplification. Сохранить transport mock logs.

## Результат и приёмка

Выполнить критерии этой задачи по [AGENTS.md](../../AGENTS.md). Использовать штатные проверки и подходящие действующие доказательства; повторять только недоказанные или затронутые изменениями проверки. При отсутствии дефекта достаточно доказанного штатного поведения. Отчёты и итоговый done.md оформляют соответствующие субагенты по общему регламенту.
