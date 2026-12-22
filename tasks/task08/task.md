# TASK-08. Стабильность обычных запросов и управляемое автосжатие

## Обязательные источники и ограничения

- [Общий план миграции](../../Rune-V2-Migration-Plan-r5.md), [реестр](../../Rune-V2-Migration-Tasks.md), [AGENTS.md](../../AGENTS.md).
- [Старое доработанное дерево OpenCode 1.19.6 taskfix](../../../opencode-desktop-fix-20261123/opencode-1.19.6).
- [Исторический патч completed-turn](../../../opencode-desktop-fix-20261123/opencode-desktop-1.19.6-completed-turn.patch), [его манифест](../../../opencode-desktop-fix-20261123/source-patch-manifest.json), [архив исходной 1.19.6](../../../opencode-desktop-fix-20261123/source-v1.19.6.tar.gz), [полный список отличий taskfix](../../../../Installers/Software/OpenCode/1.19.6-taskfix-subagent-config/Windows-x64/OpenCode-Desktop-1.19.6-Changes.md). Патч касается конкретного исправления завершённого хода; для других функций смотреть соответствующие изменённые исходники V1 и перечень отличий; патчи зависимостей находятся в [patches/](../../../opencode-desktop-fix-20261123/opencode-1.19.6/patches).
- **Старая версия и все её патчи исключительно на чтение. Менять там ничего нельзя**, в том числе конфигурацию, исходники, архивы, установщики, исходники плагинов; не выполнять сборку в старом дереве и не накладывать патчи поверх него.
- Изменения выполнять только в текущем рабочем репозитории V2. Штатные команды и окружение — [Windows-Build-Guide.md](../../Windows-Build-Guide.md). Изучить реально используемые точки входа, необходимые зависимости и применимые проектные AGENTS.md. Испытания через тестовый профиль, mock provider и новые данные; рабочие профиль, сервер, модель, Telegram, чужие процессы не трогать.

## Состояние исходников

В основном аналог. V2 checkpoint-based history уже исключает V1 rolling prune; native primary overflow retry один, measured/estimatedTotal есть. Штатный compaction.background по умолчанию true — задать false как taskfix default, сохранить возможность явно включить. Не заменять checkpoint механизм; проверить contiguous tail и диагностические причины перед переносом дополнительных сокращений.

### V1 (только чтение)

- [opencode-1.19.6/packages/opencode/src/session/compaction.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/opencode/src/session/compaction.ts), строки 618–683
- [opencode-1.19.6/packages/opencode/src/session/prompt.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/opencode/src/session/prompt.ts), строки 1111–1146

### V2 (точки входа)

- [packages/core/src/session/history.ts](../../packages/core/src/session/history.ts), строки 296–303
- [packages/core/src/session/compaction.ts](../../packages/core/src/session/compaction.ts), строки 306,435–450,768–778,848–858
- [packages/core/src/session/runner/llm.ts](../../packages/core/src/session/runner/llm.ts), строки 319,428–429,511–515
- [packages/core/src/session/context-usage.ts](../../packages/core/src/session/context-usage.ts), строки 942–967

## Техническое задание

**Зависимости:** TASK06.


1. Использовать штатную checkpoint-based history; V2 уже не использует V1 rolling prune. Проверить, что обычный запрос после tool output не меняет уже отправленную историю.
2. Установить taskfix default compaction.background=false при отсутствии явного пользовательского переопределения. Сохранить штатный явный opt-in и manual compact.
3. Подтвердить один normal primary overflow retry (отличать внутренние попытки summary), отсутствие лишнего background precompute, корректное error/threshold состояние и доступность исходных выводов.
4. Только при подтверждённом пробеле native preview длинных tool tails или диагностики overflow адаптировать соответствующий участок; дополнительные часы условны.

**Приёмка CORE-C:** обычные запросы/cache prefix, explicit opt-in, manual/auto/overflow, ошибочный checkpoint, no extra primary call, измеренный/оценочный контекст и исходная история.

## Критерии из общего плана

Префикс между обычными запросами; отсутствие precompute при default, успешное/неуспешное сжатие, manual/overflow retry и исходная история доступна. Preview длинных tool tails только при доказанном пробеле.

## Результат и приёмка

Выполнить цикл по AGENTS.md. Исполнитель сам проводит первичную проверку и сборку изменённого компонента, фиксирует diff, фактические команды и доказательства в executor-N.md. Аналитик и тестер самостоятельно записывают analyst-N.md и tester-N.md с вердиктами по критериям. При наличии FAIL вернуть работу исполнителю с полными исходными документами. После PASS исполнителя, аналитика и тестера по текущей редакции отдельный документатор в новой сессии на основе исходного ТЗ, дословных комментариев пользователя и трёх подлинных положительных отчётов оформляет итоговый done.md с подробным описанием, **что и где сделано**, затронутыми файлами, фактическими проверками и ссылками на три отчёта; актуальный полный документ обязателен для завершения. Документатор может записывать только Markdown-документы проекта, исходники менять запрещено. При изменении кода необходим новый полный цикл. Для задач проверки без правок указать, какие функции штатно работают и чем это подтверждено.
