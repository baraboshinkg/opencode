# TASK-16. Синхронный запуск — критический приоритет

## Обязательные источники и ограничения

- [Общий план миграции](../../Rune-V2-Migration-Plan-r5.md), [реестр](../../Rune-V2-Migration-Tasks.md), [AGENTS.md](../../AGENTS.md).
- [Старое доработанное дерево OpenCode 1.19.6 taskfix](../../../opencode-desktop-fix-20261123/opencode-1.19.6).
- [Исторический патч completed-turn](../../../opencode-desktop-fix-20261123/opencode-desktop-1.19.6-completed-turn.patch), [его манифест](../../../opencode-desktop-fix-20261123/source-patch-manifest.json), [архив исходной 1.19.6](../../../opencode-desktop-fix-20261123/source-v1.19.6.tar.gz), [полный список отличий taskfix](../../../../Installers/Software/OpenCode/1.19.6-taskfix-subagent-config/Windows-x64/OpenCode-Desktop-1.19.6-Changes.md). Патч касается конкретного исправления завершённого хода; для других функций смотреть соответствующие изменённые исходники V1 и перечень отличий; патчи зависимостей находятся в [patches/](../../../opencode-desktop-fix-20261123/opencode-1.19.6/patches).
- **Старая версия и все её патчи исключительно на чтение. Менять там ничего нельзя**, в том числе конфигурацию, исходники, архивы, установщики, исходники плагинов; не выполнять сборку в старом дереве и не накладывать патчи поверх него.
- Изменения выполнять только в текущем рабочем репозитории V2. Штатные команды и окружение — [Windows-Build-Guide.md](../../Windows-Build-Guide.md). Изучить реально используемые точки входа, необходимые зависимости и применимые проектные AGENTS.md. Испытания через тестовый профиль, mock provider и новые данные; рабочие профиль, сервер, модель, Telegram, чужие процессы не трогать.

## Состояние исходников

Существенный остаток, есть native primitives. Обязательный синхронный путь, default для отсутствующего или false background (V1 O/tool/task.ts:110); новый background допускается только при явно заданном true и effective enabled. Переиспользовать Job.start(background:false), block(done vs promoted) и child resume/result, отличать synchronous result от background notice, сохранить родителя/child/call и отмену. В Job API уже есть все основные примитивы; подобрать точный terminal result из завершённого хода. Не применять модельный wait как замену sync. При разрешённом promote сохранить тот же job и слот. Описание и schema native subagent отражают режим, результат и события Telegram при необходимости адаптируются к реальной семантике. Общее V1 API и проектные порты находятся вне объёма этого этапа.

### V1 (только чтение)

- [opencode-1.19.6/packages/opencode/src/tool/task.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/opencode/src/tool/task.ts), строки 279–329,368–398

### V2 (точки входа)

- [packages/core/src/tool/plugin/subagent.ts](../../packages/core/src/tool/plugin/subagent.ts), строки 36–65,204–218
- [packages/core/src/session/subagent-job.ts](../../packages/core/src/session/subagent-job.ts), строки 56–89
- [packages/core/src/job.ts](../../packages/core/src/job.ts), строки 159–169,206–217,610–639
- [packages/core/src/tool/plugin/shell.ts](../../packages/core/src/tool/plugin/shell.ts), строки 796–842
- [packages/core/src/tool/plugin/codemode-agents.ts](../../packages/core/src/tool/plugin/codemode-agents.ts), строки 205–215,445–475,538–550
- [packages/core/src/tool/plugin/wait.ts](../../packages/core/src/tool/plugin/wait.ts), строки 15–38,261–273

## Техническое задание

**Зависимости:** принятый TASK-15 policy API. Исполнитель фиксирует общий lifecycle и результат для следующей TASK-17. Проверять синхронность и идентичность result с действующим механизмом; полная проверка admission/release и Code Mode выполняется TASK-17 после его реализации, финального ответа после compaction — TASK-12.


1. Сохранить штатную точку входа native subagent. В schema/description точно отразить режим: omitted/false background выполняет синхронно, true разрешён лишь при effective setting. Реализовать одинаковую policy для нового child и follow-up. 
2. Проследить от обычного tool call до Job.start, child session creation/resume, parent/child/call identity, final assistant result, cancellation и job recovery. Пилот переиспользует Job.start с foreground/background и jobs.block для атомарного ожидания done/promoted. Подобрать точный terminal result из завершённого хода. Не инициировать новый model step, специальный модельный wait или повторный ребёнок для ожидания.
3. Развести завершение sync и фоновые notices: sync отдаёт окончательный ответ внутри исходного tool call (result, child sessionID); фоновый вид возвращает running и сообщает completed по штатному lifecycle. Перевод sync→background сохраняет тот же job и child, атомарно прекращает ожидание, не дублирует terminal result. Контракт сохраняет одну идентичность для слота, который реализует и проверяет TASK-17.
4. Обработать отмену до/после запуска, interruption child/parent, failed child, nested capabilities, permission/question wait, параллельный follow-up на уже работающего ребёнка, рестарт. Сохранить native durable recovery и только разрешённые переходы; представить открытый риск для recovery отдельно, если примитивов недостаточно.
5. Зафиксировать actual terminal job и точки admission/release для TASK-17, exact final reply contract для TASK-12; сохранить навыки, role permission, model selection V2 и события Telegram. Проверить применимую policy обоих штатных путей. TASK-17 подключает и проверяет общий admission/release для sync/async и Code Mode; TASK-12 проверяет exact final reply при compaction. Совместные сценарии повторяются в TASK-35.

**Приёмка CORE-B:** сценарий одного родителя и одного дочернего: до завершения child нет ToolResult/следующего parent model request; после него один result с полным финальным ответом; ровно один ребёнок и один завершённый lifecycle. При явном background true ответ немедленный; при disabled — отказ до запуска. При promotion один существующий job и child, один итоговый report/notice. Единый admission slot после подключения лимита проверяется в TASK-17 и TASK-35. Длинное ожидание, отказ разрешения, вопрос пользователя, отметка отмены, child failure и restart не приводят к orphan, зависанию или второму tool effect. Обязательная независимая проверка exact result/identity и тестов до этапа полной интеграции.

## Критерии из общего плана

Parent tool ждёт до финального отчёта, ровно одна доставка result, без лишнего model step/notice; permission, cancel, followup, promote, ошибка, nested child и рестарт/прерывание. Синхронное выполнение должно пройти до выпуска.

## Результат и приёмка

Выполнить цикл по AGENTS.md. Исполнитель сам проводит первичную проверку и сборку изменённого компонента, фиксирует diff, фактические команды и доказательства в executor-N.md. Аналитик и тестер самостоятельно записывают analyst-N.md и tester-N.md с вердиктами по критериям. При наличии FAIL вернуть работу исполнителю с полными исходными документами. После PASS исполнителя, аналитика и тестера по текущей редакции отдельный документатор в новой сессии на основе исходного ТЗ, дословных комментариев пользователя и трёх подлинных положительных отчётов оформляет итоговый done.md с подробным описанием, **что и где сделано**, затронутыми файлами, фактическими проверками и ссылками на три отчёта; актуальный полный документ обязателен для завершения. Документатор может записывать только Markdown-документы проекта, исходники менять запрещено. При изменении кода необходим новый полный цикл. Для задач проверки без правок указать, какие функции штатно работают и чем это подтверждено.
