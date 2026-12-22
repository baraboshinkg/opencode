# TASK-05. Enter и Ctrl+Enter

## Обязательные источники и ограничения

- [Общий план миграции](../../Rune-V2-Migration-Plan-r5.md), [реестр](../../Rune-V2-Migration-Tasks.md), [AGENTS.md](../../AGENTS.md).
- [Старое доработанное дерево OpenCode 1.19.6 taskfix](../../../opencode-desktop-fix-20261123/opencode-1.19.6).
- [Исторический патч completed-turn](../../../opencode-desktop-fix-20261123/opencode-desktop-1.19.6-completed-turn.patch), [его манифест](../../../opencode-desktop-fix-20261123/source-patch-manifest.json), [архив исходной 1.19.6](../../../opencode-desktop-fix-20261123/source-v1.19.6.tar.gz), [полный список отличий taskfix](../../../../Installers/Software/OpenCode/1.19.6-taskfix-subagent-config/Windows-x64/OpenCode-Desktop-1.19.6-Changes.md). Патч касается конкретного исправления завершённого хода; для других функций смотреть соответствующие изменённые исходники V1 и перечень отличий; патчи зависимостей находятся в [patches/](../../../opencode-desktop-fix-20261123/opencode-1.19.6/patches).
- **Старая версия и все её патчи исключительно на чтение. Менять там ничего нельзя**, в том числе конфигурацию, исходники, архивы, установщики, исходники плагинов; не выполнять сборку в старом дереве и не накладывать патчи поверх него.
- Изменения выполнять только в текущем рабочем репозитории V2. Штатные команды и окружение — [Windows-Build-Guide.md](../../Windows-Build-Guide.md). Изучить реально используемые точки входа, необходимые зависимости и применимые проектные AGENTS.md. Испытания через тестовый профиль, mock provider и новые данные; рабочие профиль, сервер, модель, Telegram, чужие процессы не трогать.

## Состояние исходников

Частично. Desktop mod+enter SubmitAlternate, newline/Mod+Return только touch. Перенастроить native binding для стандартного Enter newline / Ctrl+Enter send; не менять отдельные действия, queue/steer и IME.

### V1 (только чтение)

- [opencode-1.19.6/packages/app/src/components/prompt-input.tsx](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/app/src/components/prompt-input.tsx), строки 1313–1320,1378+

### V2 (точки входа)

- [packages/desktop/apps/desktop/src/shell/view/composer.rs](../../packages/desktop/apps/desktop/src/shell/view/composer.rs), строки 620–628
- [packages/desktop/crates/session-view/src/composer/view.rs](../../packages/desktop/crates/session-view/src/composer/view.rs), строки 470–474
- [packages/desktop/crates/opencode-ui/src/keymap/mod.rs](../../packages/desktop/crates/opencode-ui/src/keymap/mod.rs), строки 281–284

## Техническое задание

**Зависимости:** native keyboard binding baseline.

**Работы:** переиспользовать native composer actions, сделать Enter newline, Ctrl+Enter обычная отправка; определить коллизии SubmitAlternate/QueueFirst с имеющимися native shortcuts и сохранить их достижимость. Согласованные custom кейсы клавиатуры не переопределять в terminal/другом editor. UI hint соответствует effective binding.  
**Приёмка UI-B:** multiline, Ctrl+Enter ровно одна отправка, composition/IME, queue/steer/shell/slash, focus terminal/composer, отмена и ошибки.

## Критерии из общего плана

IME, slash/shell, Ctrl+Enter, plain multiline, queued submit/edit, overlay key/terminal.

## Результат и приёмка

Выполнить цикл по AGENTS.md. Исполнитель сам проводит первичную проверку и сборку изменённого компонента, фиксирует diff, фактические команды и доказательства в executor-N.md. Аналитик и тестер самостоятельно записывают analyst-N.md и tester-N.md с вердиктами по критериям. При наличии FAIL вернуть работу исполнителю с полными исходными документами. После PASS исполнителя, аналитика и тестера по текущей редакции отдельный документатор в новой сессии на основе исходного ТЗ, дословных комментариев пользователя и трёх подлинных положительных отчётов оформляет итоговый done.md с подробным описанием, **что и где сделано**, затронутыми файлами, фактическими проверками и ссылками на три отчёта; актуальный полный документ обязателен для завершения. Документатор может записывать только Markdown-документы проекта, исходники менять запрещено. При изменении кода необходим новый полный цикл. Для задач проверки без правок указать, какие функции штатно работают и чем это подтверждено.
