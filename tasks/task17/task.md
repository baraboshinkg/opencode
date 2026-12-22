# TASK-17. Ограничение количества субагентов, очереди и depth

## Обязательные источники и ограничения

- [Общий план миграции](../../Rune-V2-Migration-Plan-r5.md), [реестр](../../Rune-V2-Migration-Tasks.md), [AGENTS.md](../../AGENTS.md).
- [Старое доработанное дерево OpenCode 1.19.6 taskfix](../../../opencode-desktop-fix-20261123/opencode-1.19.6).
- [Исторический патч completed-turn](../../../opencode-desktop-fix-20261123/opencode-desktop-1.19.6-completed-turn.patch), [его манифест](../../../opencode-desktop-fix-20261123/source-patch-manifest.json), [архив исходной 1.19.6](../../../opencode-desktop-fix-20261123/source-v1.19.6.tar.gz), [полный список отличий taskfix](../../../../Installers/Software/OpenCode/1.19.6-taskfix-subagent-config/Windows-x64/OpenCode-Desktop-1.19.6-Changes.md). Патч касается конкретного исправления завершённого хода; для других функций смотреть соответствующие изменённые исходники V1 и перечень отличий; патчи зависимостей находятся в [patches/](../../../opencode-desktop-fix-20261123/opencode-1.19.6/patches).
- **Старая версия и все её патчи исключительно на чтение. Менять там ничего нельзя**, в том числе конфигурацию, исходники, архивы, установщики, исходники плагинов; не выполнять сборку в старом дереве и не накладывать патчи поверх него.
- Изменения выполнять только в текущем рабочем репозитории V2. Штатные команды и окружение — [Windows-Build-Guide.md](../../Windows-Build-Guide.md). Изучить реально используемые точки входа, необходимые зависимости и применимые проектные AGENTS.md. Испытания через тестовый профиль, mock provider и новые данные; рабочие профиль, сервер, модель, Telegram, чужие процессы не трогать.

## Состояние исходников

Отсутствует лимит одновременности; depth есть. V2 имеет depth default 2 и job lifetime, не установлен per-parent concurrency/over_limit. Ввести общий admission до создания ребёнка (-1 без лимита, 0 убирает инструмент, N>0, fail/wait), применить на обоих путях subagent и Code Mode, восстановить default depth=1 taskfix при отсутствии ключей, совместить global/project. Release один раз при settled/cancel/failure, учитывать восстановленные допущенные jobs и sync/promote общий слот.

### V1 (только чтение)

- [opencode-1.19.6/packages/opencode/src/tool/task.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/opencode/src/tool/task.ts), строки 108–133,289–328
- [opencode-1.19.6/packages/core/src/v1/config/config.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/core/src/v1/config/config.ts), строки 173–179

- [opencode-1.19.6/packages/opencode/src/tool/subagent-concurrency.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/opencode/src/tool/subagent-concurrency.ts), строки 11–59: acquire/release, очередь, сигнал отмены и per-parent счётчик.

### V2 (точки входа)

- [packages/core/src/tool/plugin/subagent.ts](../../packages/core/src/tool/plugin/subagent.ts), строки 36–65
- [packages/core/src/session/subagent-depth.ts](../../packages/core/src/session/subagent-depth.ts), строки 13
- [packages/core/src/tool/plugin/codemode-agents.ts](../../packages/core/src/tool/plugin/codemode-agents.ts), строки 380–440
- [packages/core/src/job.ts](../../packages/core/src/job.ts), строки 610–639
- [packages/schema/src/config/experimental.ts](../../packages/schema/src/config/experimental.ts)

## Техническое задание

**Зависимости:** TASK15/16, общая модель lifecycle.


1. Добавить глобальное и проектное experimental.subagent_concurrency и subagent_over_limit, значения -1 (неограниченно), 0 (недоступен), N>0 и fail/wait. При отсутствии ключей действуют -1 и fail по умолчанию. Сохранить V1 effective depth default 1 при отсутствии ключей, совместить старый/новый depth config согласно подтверждённой семантике.
2. Реализовать общий per-parent atomic admission до child creation. Проверить оба штатных пути subagent и Code Mode. Один ребёнок или его follow-up/promote сохраняет один слот, sync и async используют общий пул.
3. При wait запрос находится в ограниченной cancellable очереди без создания orphan session; учесть изменившийся лимит и закрытого родителя. Fail — понятный deterministic отказ до запуска.
4. Release exactly once по завершении/ошибке/отмене и владению. Восстановленные допущенные jobs регистрировать в общем счётчике до допуска новых. Не превышать лимит при concurrent create, отмене или сбое передачи владения. Не скрывать depth/per-parent errors.
5. Сохранить инструмент доступным только в разрешённых режимах. Не запускать дополнительные model requests.

**Приёмка CORE-B:** -1/0/1/N; sync+async общий slot, два независимых родителя и nested depth, глобальное/проектное precedence, fail/wait, отмена queued до create, отмена running, повторный follow-up, promote, failure/recovery, Code Mode. Прогон с deterministic mock и счётчиком реально стартовавших детей.

## Критерии из общего плана

Очередь двух родителей, вложенность, 0/-1/N; отмена ожидания без orphan, повторный followup не занимает второй слот, restart/recovery, Code Mode/nested call, отказ create.

## Результат и приёмка

Выполнить цикл по AGENTS.md. Исполнитель сам проводит первичную проверку и сборку изменённого компонента, фиксирует diff, фактические команды и доказательства в executor-N.md. Аналитик и тестер самостоятельно записывают analyst-N.md и tester-N.md с вердиктами по критериям. При наличии FAIL вернуть работу исполнителю с полными исходными документами. После PASS исполнителя, аналитика и тестера по текущей редакции отдельный документатор в новой сессии на основе исходного ТЗ, дословных комментариев пользователя и трёх подлинных положительных отчётов оформляет итоговый done.md с подробным описанием, **что и где сделано**, затронутыми файлами, фактическими проверками и ссылками на три отчёта; актуальный полный документ обязателен для завершения. Документатор может записывать только Markdown-документы проекта, исходники менять запрещено. При изменении кода необходим новый полный цикл. Для задач проверки без правок указать, какие функции штатно работают и чем это подтверждено.
