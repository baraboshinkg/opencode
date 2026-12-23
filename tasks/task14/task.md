# TASK-14. Наследование трёх параметров отображения

## Обязательные источники и ограничения

- [Общий план миграции](../../Rune-V2-Migration-Plan-r5.md), [реестр](../../Rune-V2-Migration-Tasks.md), [AGENTS.md](../../AGENTS.md).
- [Старое доработанное дерево OpenCode 1.19.6 taskfix](../../../opencode-desktop-fix-20261123/opencode-1.19.6).
- [Полный список отличий taskfix](../../../../Installers/Software/OpenCode/1.19.6-taskfix-subagent-config/Windows-x64/OpenCode-Desktop-1.19.6-Changes.md). Использовать исходники и материалы, относящиеся к текущей функции; при необходимости обращаться к [архиву V1](../../../opencode-desktop-fix-20261123/source-v1.19.6.tar.gz) и [патчам зависимостей](../../../opencode-desktop-fix-20261123/opencode-1.19.6/patches).
- **Старая версия и все её патчи исключительно на чтение. Менять там ничего нельзя**, в том числе конфигурацию, исходники, архивы, установщики, исходники плагинов; не выполнять сборку в старом дереве и не накладывать патчи поверх него.
- Изменения выполнять только в текущем рабочем репозитории V2. Штатные команды и окружение — [Windows-Build-Guide.md](../../Windows-Build-Guide.md). Изучить относящиеся к этой функции точки входа, зависимости и применимые проектные инструкции. Предварительное состояние исходников в ТЗ — указатели для проверки; уже работающий штатный механизм сохраняется. Испытания через тестовый профиль, mock provider и новые данные; рабочие профиль, сервер, модель, Telegram, чужие процессы не трогать.

## Состояние исходников

Отсутствует наследование эквивалентных display toggles. Native global detail и child helpers; добавить per-root overlay и реактивное наследование reasoning, shell, edit ко всем потомкам; native ручная disclosure локальна.

### V1 (только чтение)

- [opencode-1.19.6/packages/app/src/context/local.tsx](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/app/src/context/local.tsx), строки 386–425

### V2 (точки входа)

- [packages/desktop/apps/desktop/src/shell/view/session/host.rs](../../packages/desktop/apps/desktop/src/shell/view/session/host.rs), строки 98–99,547–596
- [packages/desktop/apps/desktop/src/session/events/mod.rs](../../packages/desktop/apps/desktop/src/session/events/mod.rs), строки 590+

## Техническое задание

**Зависимости:** принятый TASK-13, его state contract и native child hierarchy. Реализовать resolution/invalidation, затем проверить совместную работу уже готового UI и наследования.

**Работы:** определить root текущей сессии через реальные parent IDs и reusable child helpers. Overlay reasoning/shell/edit берётся из соответствующего root при прямом входе в child и меняется реактивно, в том числе у вложенных descendants. Manual disclosure отдельного блока локальна. Multiwindow readback, смена active root и отсутствующая lineage.  
**Приёмка UI-B:** использовать сессии/fixture TASK-13, проверять наследование и изменение отображения; root A/B с различными настройками, nested и прямой переход к child, обновление root при открытом дочернем окне, ручное раскрытие блока, отсутствие cross-session утечки.

## Критерии из общего плана

Два root, nested/direct link, open child и обновление родителя, local manual control, несколько окон.

## Результат и приёмка

Выполнить критерии этой задачи по [AGENTS.md](../../AGENTS.md). Использовать штатные проверки и подходящие действующие доказательства; повторять только недоказанные или затронутые изменениями проверки. При отсутствии дефекта достаточно доказанного штатного поведения. Отчёты и итоговый done.md оформляют соответствующие субагенты по общему регламенту.
