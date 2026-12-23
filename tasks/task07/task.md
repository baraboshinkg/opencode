# TASK-07. Русские промпты, оригиналы пользовательских сообщений/ссылок/изображений

## Обязательные источники и ограничения

- [Общий план миграции](../../Rune-V2-Migration-Plan-r5.md), [реестр](../../Rune-V2-Migration-Tasks.md), [AGENTS.md](../../AGENTS.md).
- [Старое доработанное дерево OpenCode 1.19.6 taskfix](../../../opencode-desktop-fix-20261123/opencode-1.19.6).
- [Полный список отличий taskfix](../../../../Installers/Software/OpenCode/1.19.6-taskfix-subagent-config/Windows-x64/OpenCode-Desktop-1.19.6-Changes.md). Использовать исходники и материалы, относящиеся к текущей функции; при необходимости обращаться к [архиву V1](../../../opencode-desktop-fix-20261123/source-v1.19.6.tar.gz) и [патчам зависимостей](../../../opencode-desktop-fix-20261123/opencode-1.19.6/patches). [Патч completed-turn](../../../opencode-desktop-fix-20261123/opencode-desktop-1.19.6-completed-turn.patch) и [его манифест](../../../opencode-desktop-fix-20261123/source-patch-manifest.json) относятся к конкретному исправлению завершённого хода.
- **Старая версия и все её патчи исключительно на чтение. Менять там ничего нельзя**, в том числе конфигурацию, исходники, архивы, установщики, исходники плагинов; не выполнять сборку в старом дереве и не накладывать патчи поверх него.
- Изменения выполнять только в текущем рабочем репозитории V2. Штатные команды и окружение — [Windows-Build-Guide.md](../../Windows-Build-Guide.md). Изучить относящиеся к этой функции точки входа, зависимости и применимые проектные инструкции. Предварительное состояние исходников в ТЗ — указатели для проверки; уже работающий штатный механизм сохраняется. Испытания через тестовый профиль, mock provider и новые данные; рабочие профиль, сервер, модель, Telegram, чужие процессы не трогать.

## Состояние исходников

Частично. V2 уже читает историю до компакции; search возвращает user text без исходных изображений. Использовать native blobs/history/read с точной привязкой к сессии, обеспечить исходные bytes изображений, дословные сообщения и ссылки. Перевести действующие V2 промпты, русский по умолчанию если пользователь прямо не просил иной язык. Не дублировать общий ref-block TASK-06.

### V1 (только чтение)

- [opencode-1.19.6/packages/opencode/src/session/compaction-materials.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/opencode/src/session/compaction-materials.ts), строки 118–174
- [opencode-1.19.6/packages/opencode/src/session/desktop-prompts.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/opencode/src/session/desktop-prompts.ts), строки 27–42
- [opencode-1.19.6/packages/opencode/src/session/prompt.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/opencode/src/session/prompt.ts), строки 1111–1146

### V2 (точки входа)

- [packages/core/src/tool/plugin/session-search.ts](../../packages/core/src/tool/plugin/session-search.ts), строки 35–48,77–84
- [packages/core/src/session/search.ts](../../packages/core/src/session/search.ts), строки 404–425,462–470
- [packages/core/src/session/blob.ts](../../packages/core/src/session/blob.ts), строки 149–196,204–219
- [packages/core/src/session/context.ts](../../packages/core/src/session/context.ts), строки 89–92
- [packages/core/src/plugin/agent.ts](../../packages/core/src/plugin/agent.ts), строки 8–28
- [packages/core/src/plugin/system-prompt](../../packages/core/src/plugin/system-prompt)
- [packages/core/src/session/runner/prompt/system.txt](../../packages/core/src/session/runner/prompt/system.txt)

## Техническое задание

**Зависимости:** принятый TASK-06 ref/history contract. Инвентаризировать действующие prompt ID/default и зафиксировать схему в отчёте TASK-07 с учётом ТЗ TASK-10; завершить русский default и сохранение материалов. TASK-10 после этого реализует каталог и overrides по зафиксированной схеме.


1. Инвентаризировать действительно действующие V2 builtin prompts с их ролью/владельцем и местом подстановки: primary, title, generate, compaction и native tools/subagent по фактическим источникам. Для каждого сохранить семантику, служебные placeholders, примеры tool/protocol и структуру. Русский язык общения по умолчанию, если пользователь явно не просит другой.
2. Добавить в compaction prompt требования дословного сохранения пользовательских сообщений и URL, доступности исходных изображений. Использовать единый ref-block TASK06; summary не меняет оригиналы. Сохранять сообщения и ссылки дословно и изображения в исходном виде; использовать существующее хранилище и ссылки на оригиналы, без повторного копирования неизменившихся изображений в каждый summary.
3. Проверить native retrieval: text history до checkpoint уже есть, изображения не возвращаются через тот же search. Переиспользовать существующие media/blob/read; обеспечить безопасное same-session получение исходного изображения/длинного текста по фиксированному ID/ссылке. Не предоставлять доступ к материалам другой сессии.
4. Согласовать русский defaults с catalogue TASK10, связать actual request kinds с effective шаблонами.

**Приёмка CORE-C:** использовать общий сценарий TASK-06 с двумя сжатиями и дополнить проверку оригиналов и языка; тексты и ссылки побайтно/Unicode сохранены, hash original image совпадает, retrieved content в нужной сессии, отказ чужого ID. Пользовательский явно указанный иной язык соблюдается; роль и tool schemas не ломаются.

## Критерии из общего плана

Проверка фактического wire, хеш оригинала и ссылки после 2 компакций, команды/права, явный иной язык и новые prompt kinds.

## Результат и приёмка

Выполнить критерии этой задачи по [AGENTS.md](../../AGENTS.md). Использовать штатные проверки и подходящие действующие доказательства; повторять только недоказанные или затронутые изменениями проверки. При отсутствии дефекта достаточно доказанного штатного поведения. Отчёты и итоговый done.md оформляют соответствующие субагенты по общему регламенту.
