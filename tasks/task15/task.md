# TASK-15. Настройка фоновых субагентов и серверный запрет

## Обязательные источники и ограничения

- [Общий план миграции](../../Rune-V2-Migration-Plan-r5.md), [реестр](../../Rune-V2-Migration-Tasks.md), [AGENTS.md](../../AGENTS.md).
- [Старое доработанное дерево OpenCode 1.19.6 taskfix](../../../opencode-desktop-fix-20261123/opencode-1.19.6).
- [Исторический патч completed-turn](../../../opencode-desktop-fix-20261123/opencode-desktop-1.19.6-completed-turn.patch), [его манифест](../../../opencode-desktop-fix-20261123/source-patch-manifest.json), [архив исходной 1.19.6](../../../opencode-desktop-fix-20261123/source-v1.19.6.tar.gz), [полный список отличий taskfix](../../../../Installers/Software/OpenCode/1.19.6-taskfix-subagent-config/Windows-x64/OpenCode-Desktop-1.19.6-Changes.md). Патч касается конкретного исправления завершённого хода; для других функций смотреть соответствующие изменённые исходники V1 и перечень отличий; патчи зависимостей находятся в [patches/](../../../opencode-desktop-fix-20261123/opencode-1.19.6/patches).
- **Старая версия и все её патчи исключительно на чтение. Менять там ничего нельзя**, в том числе конфигурацию, исходники, архивы, установщики, исходники плагинов; не выполнять сборку в старом дереве и не накладывать патчи поверх него.
- Изменения выполнять только в текущем рабочем репозитории V2. Штатные команды и окружение — [Windows-Build-Guide.md](../../Windows-Build-Guide.md). Изучить реально используемые точки входа, необходимые зависимости и применимые проектные AGENTS.md. Испытания через тестовый профиль, mock provider и новые данные; рабочие профиль, сервер, модель, Telegram, чужие процессы не трогать.

## Состояние исходников

Частично. V2 уже умеет session metadata/update и перевод jobs в фон, но background_subagents config отсутствует, tool default strictly background. Добавить effective session→project→global→env policy (явные false/true), capability и gate для subagent job type в native promote, сохранить shell независимым. Sync implementation в TASK-16; UI отдельно.

### V1 (только чтение)

- [opencode-1.19.6/packages/core/src/v1/config/config.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/core/src/v1/config/config.ts), строки 173–179
- [opencode-1.19.6/packages/opencode/src/config/config.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/opencode/src/config/config.ts), строки 119
- [opencode-1.19.6/packages/opencode/src/session/session.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/opencode/src/session/session.ts), строки 224–225
- [opencode-1.19.6/packages/opencode/src/tool/task.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/opencode/src/tool/task.ts), строки 108–120
- [opencode-1.19.6/packages/opencode/src/server/routes/instance/httpapi/handlers/experimental.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/opencode/src/server/routes/instance/httpapi/handlers/experimental.ts), строки 164–176

### V2 (точки входа)

- [packages/core/src/tool/plugin/subagent.ts](../../packages/core/src/tool/plugin/subagent.ts), строки 36–65,204–218
- [packages/core/src/session.ts](../../packages/core/src/session.ts), строки 572–593
- [packages/core/src/job.ts](../../packages/core/src/job.ts), строки 201–204,676–701

## Техническое задание

**Зависимости:** TASK-29–31. Исполнитель фиксирует политику/capability и контракт жизненного цикла с учётом исходных ТЗ TASK-16/17; затем TASK-16 и TASK-17 последовательно реализуют свои части. Проверка политики в TASK-15 использует штатный job path.


1. Добавить schema/config явно булевого experimental.background_subagents с разрешением effective значения по цепочке session → project → global → OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS → OPENCODE_EXPERIMENTAL. Отличать отсутствие значения от false.
2. Переиспользовать штатные session metadata/update, создать необходимый типизированный server capability и read/write путь для desktop. Shared/config контракты определяет CORE; UI использует один authoritative API.
3. Перед любым новым background subagent и переводом действующего sync job в фон проверить effective setting, parent/child relation и тип job. Применить к обычным субагентам, без изменения механизма shell/codemode shell jobs. Запущенное ранее разрешённое фоновое задание завершает работу штатно.
4. На update failure вернуть точную ошибку, сохранить прежнее effective state.

**Приёмка CORE-A на этом шаге:** две новые сессии, разные project/global значения, env fallback, explicit false/true, изменение session override через API, отказ сервера и отсутствующий capability; disabled блокирует новый background и вызов promotion через штатный Job primitive до side effect, ранее разрешённая задача завершается, shell независим. Подготовить фикстуры TASK16/17. Полный сценарий реального sync→promotion и единичной доставки проверить в TASK-16; UI pending draft/смена и перенос override в новую сессию — в TASK-13; общий сценарий повторить в TASK-35.

## Критерии из общего плана

Две сессии/проекта, смена настройки через API, отсутствующий capability и ошибки; false блокирует новые background/promotion до side effect, существующая задача завершается. Требования draft и полный sync→promotion/результат сохраняются и подтверждаются соответственно TASK-13 и TASK-16, затем TASK-35.

## Результат и приёмка

Выполнить цикл по AGENTS.md. Исполнитель сам проводит первичную проверку и сборку изменённого компонента, фиксирует diff, фактические команды и доказательства в executor-N.md. Аналитик и тестер самостоятельно записывают analyst-N.md и tester-N.md с вердиктами по критериям. При наличии FAIL вернуть работу исполнителю с полными исходными документами. После PASS исполнителя, аналитика и тестера по текущей редакции отдельный документатор в новой сессии на основе исходного ТЗ, дословных комментариев пользователя и трёх подлинных положительных отчётов оформляет итоговый done.md с подробным описанием, **что и где сделано**, затронутыми файлами, фактическими проверками и ссылками на три отчёта; актуальный полный документ обязателен для завершения. Документатор может записывать только Markdown-документы проекта, исходники менять запрещено. При изменении кода необходим новый полный цикл. Для задач проверки без правок указать, какие функции штатно работают и чем это подтверждено.
