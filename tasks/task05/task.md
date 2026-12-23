# TASK-05. Enter и Ctrl+Enter

## Обязательные источники и ограничения

- [Общий план миграции](../../Rune-V2-Migration-Plan-r5.md), [реестр](../../Rune-V2-Migration-Tasks.md), [AGENTS.md](../../AGENTS.md).
- [Старое доработанное дерево OpenCode 1.19.6 taskfix](../../../opencode-desktop-fix-20261123/opencode-1.19.6).
- [Полный список отличий taskfix](../../../../Installers/Software/OpenCode/1.19.6-taskfix-subagent-config/Windows-x64/OpenCode-Desktop-1.19.6-Changes.md). Использовать исходники и материалы, относящиеся к текущей функции; при необходимости обращаться к [архиву V1](../../../opencode-desktop-fix-20261123/source-v1.19.6.tar.gz) и [патчам зависимостей](../../../opencode-desktop-fix-20261123/opencode-1.19.6/patches).
- **Старая версия и все её патчи исключительно на чтение. Менять там ничего нельзя**, в том числе конфигурацию, исходники, архивы, установщики, исходники плагинов; не выполнять сборку в старом дереве и не накладывать патчи поверх него.
- Изменения выполнять только в текущем рабочем репозитории V2. Штатные команды и окружение — [Windows-Build-Guide.md](../../Windows-Build-Guide.md). Изучить относящиеся к этой функции точки входа, зависимости и применимые проектные инструкции. Предварительное состояние исходников в ТЗ — указатели для проверки; уже работающий штатный механизм сохраняется. Испытания через тестовый профиль, mock provider и новые данные; рабочие профиль, сервер, модель, Telegram, чужие процессы не трогать.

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
**Приёмка UI-B:** использовать штатный composer/stories и mock, проверять изменённые привязки; multiline, Ctrl+Enter ровно одна отправка, composition/IME, queue/steer/shell/slash, focus terminal/composer, отмена и ошибки.

## Критерии из общего плана

IME, slash/shell, Ctrl+Enter, plain multiline, queued submit/edit, overlay key/terminal.

## Результат и приёмка

Выполнить критерии этой задачи по [AGENTS.md](../../AGENTS.md). Использовать штатные проверки и подходящие действующие доказательства; повторять только недоказанные или затронутые изменениями проверки. При отсутствии дефекта достаточно доказанного штатного поведения. Отчёты и итоговый done.md оформляют соответствующие субагенты по общему регламенту.
