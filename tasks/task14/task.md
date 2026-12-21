# TASK-14. Наследование трёх параметров отображения

## Обязательные источники и ограничения

- [Общий план миграции](../../Rune-V2-Migration-Plan-r5.md), [реестр](../../Rune-V2-Migration-Tasks.md), [AGENTS.md](../../AGENTS.md).
- [Старое доработанное дерево OpenCode 1.19.6 taskfix](../../../opencode-desktop-fix-20261123/opencode-1.19.6).
- [Исторический патч completed-turn](../../../opencode-desktop-fix-20261123/opencode-desktop-1.19.6-completed-turn.patch), [его манифест](../../../opencode-desktop-fix-20261123/source-patch-manifest.json), [архив исходной 1.19.6](../../../opencode-desktop-fix-20261123/source-v1.19.6.tar.gz), [полный список отличий taskfix](../../../../Installers/Software/OpenCode/1.19.6-taskfix-subagent-config/Windows-x64/OpenCode-Desktop-1.19.6-Changes.md). Патч касается конкретного исправления завершённого хода; для других функций смотреть соответствующие изменённые исходники V1 и перечень отличий; патчи зависимостей находятся в [patches/](../../../opencode-desktop-fix-20261123/opencode-1.19.6/patches).
- **Старая версия и все её патчи исключительно на чтение. Менять там ничего нельзя**, в том числе конфигурацию, исходники, архивы, установщики, исходники плагинов; не выполнять сборку в старом дереве и не накладывать патчи поверх него.
- Изменения выполнять только в текущем рабочем репозитории V2. Штатные команды и окружение — [Windows-Build-Guide.md](../../Windows-Build-Guide.md). Изучить реально используемые точки входа, необходимые зависимости и применимые проектные AGENTS.md. Испытания через тестовый профиль, mock provider и новые данные; рабочие профиль, сервер, модель, Telegram, чужие процессы не трогать.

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
**Приёмка UI-B:** root A/B с различными настройками, nested и прямой переход к child, обновление root при открытом дочернем окне, ручное раскрытие блока, отсутствие cross-session утечки.

## Критерии из общего плана

Два root, nested/direct link, open child и обновление родителя, local manual control, несколько окон.

## Результат и приёмка

Выполнить цикл по AGENTS.md. Исполнитель сам проводит первичную проверку и сборку изменённого компонента, фиксирует diff, фактические команды и доказательства в executor-N.md. Аналитик и тестер самостоятельно записывают analyst-N.md и tester-N.md с вердиктами по критериям. При наличии FAIL вернуть работу исполнителю с полными исходными документами. После PASS аналитика и тестера по текущей редакции исполнитель в новой сессии на основе исходного ТЗ, своего отчёта и подлинных заключений оформляет только итоговый done.md с подробным описанием, **что и где сделано**, затронутыми файлами, фактическими проверками и ссылками на три отчёта; актуальный полный документ обязателен для завершения. При изменении кода необходим новый полный цикл. Для задач проверки без правок указать, какие функции штатно работают и чем это подтверждено.
