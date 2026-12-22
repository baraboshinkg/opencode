# TASK-30. Изолировать новый профиль, сервис и выбор плагинов

Соответствие общему плану — ENV-02.

## Обязательные источники и ограничения

- [Общий план миграции](../../Rune-V2-Migration-Plan-r5.md), [реестр](../../Rune-V2-Migration-Tasks.md), [AGENTS.md](../../AGENTS.md).
- [Старое доработанное дерево OpenCode 1.19.6 taskfix](../../../opencode-desktop-fix-20261123/opencode-1.19.6).
- [Исторический патч completed-turn](../../../opencode-desktop-fix-20261123/opencode-desktop-1.19.6-completed-turn.patch), [его манифест](../../../opencode-desktop-fix-20261123/source-patch-manifest.json), [архив исходной 1.19.6](../../../opencode-desktop-fix-20261123/source-v1.19.6.tar.gz), [полный список отличий taskfix](../../../../Installers/Software/OpenCode/1.19.6-taskfix-subagent-config/Windows-x64/OpenCode-Desktop-1.19.6-Changes.md). Патч касается конкретного исправления завершённого хода; для других функций смотреть соответствующие изменённые исходники V1 и перечень отличий; патчи зависимостей находятся в [patches/](../../../opencode-desktop-fix-20261123/opencode-1.19.6/patches).
- **Старая версия и все её патчи исключительно на чтение. Менять там ничего нельзя**, в том числе конфигурацию, исходники, архивы, установщики, исходники плагинов; не выполнять сборку в старом дереве и не накладывать патчи поверх него.
- Изменения выполнять только в текущем рабочем репозитории V2. Штатные команды и окружение — [Windows-Build-Guide.md](../../Windows-Build-Guide.md). Изучить реально используемые точки входа, необходимые зависимости и применимые проектные AGENTS.md. Испытания через тестовый профиль, mock provider и новые данные; рабочие профиль, сервер, модель, Telegram, чужие процессы не трогать.

## Исходники и материалы

- [packages/desktop/apps/desktop/src/workspace/system/dirs.rs](../../packages/desktop/apps/desktop/src/workspace/system/dirs.rs)
- [packages/desktop/apps/desktop/src/workspace/lifecycle/storage.rs](../../packages/desktop/apps/desktop/src/workspace/lifecycle/storage.rs)
- [packages/cli/src/database-path.ts](../../packages/cli/src/database-path.ts)
- [packages/desktop/apps/desktop/src/workspace/servers/sidecar/mod.rs](../../packages/desktop/apps/desktop/src/workspace/servers/sidecar/mod.rs)
- [packages/core/src/plugin/module.ts](../../packages/core/src/plugin/module.ts)
- [packages/core/src/plugin/source-directory.ts](../../packages/core/src/plugin/source-directory.ts)

## Техническое задание

**Зависимости:** принятый TASK-29 (ENV-01) и проверенный по исходникам текущий V2 API для mock-сессии. Будущие изменения CORE не требуются для базовой проверки; их взаимодействия проверяются в соответствующих последующих задачах. **Работы:**

1. Трассировать все директории desktop и V2 server — data/config/cache/state/SQLite/WAL, credentials references, service registration, browser profile; обеспечить отдельные тестовые пути, loopback и уникальный порт. Новый профиль создаёт свои defaults, старые значения не копируются.
2. Исключить входы автоимпорта старых Electron settings/tabs/SQLite/history и автоматический выбор чужой UI/CLI service. V2 stock debug isolated flag задаёт 0.0.0.0; тестовый bind должен быть loopback. Установить фактическое значение OPENCODE_DB и владелец сервиса.
3. Подготовить новые минимальные конфигурации для fake provider/Telegram; исключить автоподключение рабочих MCP, моделей, SSH/WSL, disabled delivery. Плагины V2 подключать явным подтверждённым списком; несовместимые старые entrypoints исключить до импорта. Проверить unsafe project guard detection/fail-closed, при этом проектные порты находятся вне объёма.
4. Зафиксировать исходное состояние protected paths и owner/ACL, проверить I/O boundary. Подготовить bounded cleanup только своих процессов и временных объектов.

**Исходники:** D/apps/desktop/src/workspace/system/dirs.rs:5–24,131–150, workspace/lifecycle/storage.rs:293–301, packages/cli/src/database-path.ts:4–12; D/apps/desktop/src/workspace/servers/sidecar/mod.rs:687–705,742–766, shell_env.rs:95–104; C/plugin/module.ts:48–75,98–110,253–270, C/plugin/source-directory.ts:7–32.  
**Приёмка:** старые profile/config/DB и процессы неизменны, нет импортированных данных, непричастный сервис не захвачен, тестовый запрос направлен только в mock. Проблема доступа/импорта/лишнего подключения — остановка и диагностика.

**Дополнительная приёмка:** первая новая mock-сессия завершается, фактические клиент, CLI, API и версии подтверждены, после штатного выхода собственные процессы завершены.

## Результат и приёмка

Выполнить цикл по AGENTS.md. Исполнитель сам проводит первичную проверку и сборку изменённого компонента, фиксирует diff, фактические команды и доказательства в executor-N.md. Аналитик и тестер самостоятельно записывают analyst-N.md и tester-N.md с вердиктами по критериям. При наличии FAIL вернуть работу исполнителю с полными исходными документами. После PASS исполнителя, аналитика и тестера по текущей редакции отдельный документатор в новой сессии на основе исходного ТЗ, дословных комментариев пользователя и трёх подлинных положительных отчётов оформляет итоговый done.md с подробным описанием, **что и где сделано**, затронутыми файлами, фактическими проверками и ссылками на три отчёта; актуальный полный документ обязателен для завершения. Документатор может записывать только Markdown-документы проекта, исходники менять запрещено. При изменении кода необходим новый полный цикл. Для задач проверки без правок указать, какие функции штатно работают и чем это подтверждено.
