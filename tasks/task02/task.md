# TASK-02. Инкрементальный Markdown и стабильность отображения

## Обязательные источники и ограничения

- [Общий план миграции](../../Rune-V2-Migration-Plan-r5.md), [реестр](../../Rune-V2-Migration-Tasks.md), [AGENTS.md](../../AGENTS.md).
- [Старое доработанное дерево OpenCode 1.19.6 taskfix](../../../opencode-desktop-fix-20261123/opencode-1.19.6).
- [Исторический патч completed-turn](../../../opencode-desktop-fix-20261123/opencode-desktop-1.19.6-completed-turn.patch), [его манифест](../../../opencode-desktop-fix-20261123/source-patch-manifest.json), [архив исходной 1.19.6](../../../opencode-desktop-fix-20261123/source-v1.19.6.tar.gz), [полный список отличий taskfix](../../../../Installers/Software/OpenCode/1.19.6-taskfix-subagent-config/Windows-x64/OpenCode-Desktop-1.19.6-Changes.md). Патч касается конкретного исправления завершённого хода; для других функций смотреть соответствующие изменённые исходники V1 и перечень отличий; патчи зависимостей находятся в [patches/](../../../opencode-desktop-fix-20261123/opencode-1.19.6/patches).
- **Старая версия и все её патчи исключительно на чтение. Менять там ничего нельзя**, в том числе конфигурацию, исходники, архивы, установщики, исходники плагинов; не выполнять сборку в старом дереве и не накладывать патчи поверх него.
- Изменения выполнять только в текущем рабочем репозитории V2. Штатные команды и окружение — [Windows-Build-Guide.md](../../Windows-Build-Guide.md). Изучить реально используемые точки входа, необходимые зависимости и применимые проектные AGENTS.md. Испытания через тестовый профиль, mock provider и новые данные; рабочие профиль, сервер, модель, Telegram, чужие процессы не трогать.

## Состояние исходников

Аналог в коде; паритет не проверен. Нативные revision/projection, settled prefix и retained cache. Проверка полного lifecycle включая sealed parts; при отказе править native cache и invalidation, не портировать JS pipeline.

### V1 (только чтение)

- [opencode-1.19.6/packages/session-ui/src/components/markdown.tsx](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/session-ui/src/components/markdown.tsx), строки 395–508,547–554
- [opencode-1.19.6/packages/session-ui/src/components/message-part.tsx](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/session-ui/src/components/message-part.tsx), строки 1692–1695,1752–1755

### V2 (точки входа)

- [packages/desktop/crates/session-view/src/timeline/projection.rs](../../packages/desktop/crates/session-view/src/timeline/projection.rs), строки 1–3,57,182–190,738+
- [packages/desktop/crates/session-view/src/timeline/stream_prefix.rs](../../packages/desktop/crates/session-view/src/timeline/stream_prefix.rs), строки 553+
- [packages/desktop/crates/session-view/src/line_reveal/drip.rs](../../packages/desktop/crates/session-view/src/line_reveal/drip.rs), строки 126–137

## Техническое задание

1. Воспроизвести A→B→C→D быстрых снимков Markdown, кода и reasoning, в том числе Unicode, незавершённые и завершённые части, смену вкладки и закрытие.
2. Установить фактическую работу retained cache, settled prefix и invalidation, проверить stale frame, отступы/высоту, manual scroll и память на одинаковых входных данных.
3. При доказанном отказе минимально изменить нативный механизм, повторить сценарии.

**Приёмка:** последняя версия каждой части и завершённый Markdown отображаются корректно; нет устаревших кадров, дрожания и скачка при смене формата; результаты latency/frame/RSS сохранены.

## Критерии из общего плана

Быстрые A/B/C/D snapshots, Unicode, Markdown/код, завершённые части, смена вкладки/закрытие; память и stale render.

## Результат и приёмка

Выполнить цикл по AGENTS.md. Исполнитель сам проводит первичную проверку и сборку изменённого компонента, фиксирует diff, фактические команды и доказательства в executor-N.md. Аналитик и тестер самостоятельно записывают analyst-N.md и tester-N.md с вердиктами по критериям. При наличии FAIL вернуть работу исполнителю с полными исходными документами. После PASS исполнителя, аналитика и тестера по текущей редакции отдельный документатор в новой сессии на основе исходного ТЗ, дословных комментариев пользователя и трёх подлинных положительных отчётов оформляет итоговый done.md с подробным описанием, **что и где сделано**, затронутыми файлами, фактическими проверками и ссылками на три отчёта; актуальный полный документ обязателен для завершения. Документатор может записывать только Markdown-документы проекта, исходники менять запрещено. При изменении кода необходим новый полный цикл. Для задач проверки без правок указать, какие функции штатно работают и чем это подтверждено.
