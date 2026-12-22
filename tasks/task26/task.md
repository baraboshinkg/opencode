# TASK-26. Завершение принадлежащих экземпляру процессов

## Обязательные источники и ограничения

- [Общий план миграции](../../Rune-V2-Migration-Plan-r5.md), [реестр](../../Rune-V2-Migration-Tasks.md), [AGENTS.md](../../AGENTS.md).
- [Старое доработанное дерево OpenCode 1.19.6 taskfix](../../../opencode-desktop-fix-20261123/opencode-1.19.6).
- [Исторический патч completed-turn](../../../opencode-desktop-fix-20261123/opencode-desktop-1.19.6-completed-turn.patch), [его манифест](../../../opencode-desktop-fix-20261123/source-patch-manifest.json), [архив исходной 1.19.6](../../../opencode-desktop-fix-20261123/source-v1.19.6.tar.gz), [полный список отличий taskfix](../../../../Installers/Software/OpenCode/1.19.6-taskfix-subagent-config/Windows-x64/OpenCode-Desktop-1.19.6-Changes.md). Патч касается конкретного исправления завершённого хода; для других функций смотреть соответствующие изменённые исходники V1 и перечень отличий; патчи зависимостей находятся в [patches/](../../../opencode-desktop-fix-20261123/opencode-1.19.6/patches).
- **Старая версия и все её патчи исключительно на чтение. Менять там ничего нельзя**, в том числе конфигурацию, исходники, архивы, установщики, исходники плагинов; не выполнять сборку в старом дереве и не накладывать патчи поверх него.
- Изменения выполнять только в текущем рабочем репозитории V2. Штатные команды и окружение — [Windows-Build-Guide.md](../../Windows-Build-Guide.md). Изучить реально используемые точки входа, необходимые зависимости и применимые проектные AGENTS.md. Испытания через тестовый профиль, mock provider и новые данные; рабочие профиль, сервер, модель, Telegram, чужие процессы не трогать.

## Состояние исходников

Частично, сквозной forced cleanup не подтверждён. Native dispose/quit managed service stop и bounded PID terminate есть. Windows trampoline намеренно отсоединяет CLI и MCP; forced path проверяет только зарегистрированный PID. Проверить service/MCP cleanup, восстановить ownership защиту и Job Object/эквивалент для собственного выделенного taskfix сервиса до выполнения дочерних инструментов, empty после forced exit; чужие detached сервера не захватывать. Новая изолированная конфигурация из [TASK-30](../task30/task.md).

### V1 (только чтение)

- [opencode-1.19.6/packages/desktop/src/main/server.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/desktop/src/main/server.ts), строки 102,173
- [opencode-1.19.6/packages/desktop/src/main/windows-server-job.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/desktop/src/main/windows-server-job.ts), строки 9
- [opencode-1.19.6/packages/desktop/scripts/windows-server-job.cs](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/desktop/scripts/windows-server-job.cs), строки 23–54,81–85

### V2 (точки входа)

- [packages/desktop/apps/desktop/src/workspace/servers/sidecar/mod.rs](../../packages/desktop/apps/desktop/src/workspace/servers/sidecar/mod.rs), строки 406–436,687–705,742–766
- [packages/desktop/apps/desktop/src/workspace/servers/sidecar/service.rs](../../packages/desktop/apps/desktop/src/workspace/servers/sidecar/service.rs), строки 727–775
- [packages/desktop/apps/desktop/src/workspace/servers/sidecar/process.rs](../../packages/desktop/apps/desktop/src/workspace/servers/sidecar/process.rs), строки 68–82,180–193
- [packages/cli/src/server-process.ts](../../packages/cli/src/server-process.ts), строки 235–239

## Техническое задание

**Зависимости:** ENV-02 service ownership.

 
1. Трассировать actual native managed sidecar start/trampoline/service stop и MCP child tree на тестовой копии. Определить строгое владение и штатную cleanup; native forced path проверяет PID, доказательство дочернего empty пока отсутствует.
2. Если дерево не гарантируется, использовать Job Object/verified equivalent для собственной выделенной службы до старта дочерних инструментов; обеспечить graceful shutdown и bounded escalation с доказательством empty. Не захватывать detached/reused чужой service.
3. Обработать повтор Exit, аварийное завершение, child failure и невозможность завершения, сохранить точную диагностику. Установить предел ожидания и источник подтверждения. 
4. Не изменять нативные уведомления/tray policy в рамках этой задачи.

**Приёмка SYSTEM-A:** тестовый MCP с вложенным child, native Exit и forced owner exit, ноль собственных процессов, unrelated CLI/WSL/process unaffected, повтор/reopen штатно. При неизвестном ownership прекратить зависимое действие.

## Критерии из общего плана

Штатный и аварийный Exit, blocked MCP с дочерним процессом, verified own tree empty, чужой CLI/WSL не затронут, отказ и повтор.

## Результат и приёмка

Выполнить цикл по AGENTS.md. Исполнитель сам проводит первичную проверку и сборку изменённого компонента, фиксирует diff, фактические команды и доказательства в executor-N.md. Аналитик и тестер самостоятельно записывают analyst-N.md и tester-N.md с вердиктами по критериям. При наличии FAIL вернуть работу исполнителю с полными исходными документами. После PASS исполнителя, аналитика и тестера по текущей редакции отдельный документатор в новой сессии на основе исходного ТЗ, дословных комментариев пользователя и трёх подлинных положительных отчётов оформляет итоговый done.md с подробным описанием, **что и где сделано**, затронутыми файлами, фактическими проверками и ссылками на три отчёта; актуальный полный документ обязателен для завершения. Документатор может записывать только Markdown-документы проекта, исходники менять запрещено. При изменении кода необходим новый полный цикл. Для задач проверки без правок указать, какие функции штатно работают и чем это подтверждено.
