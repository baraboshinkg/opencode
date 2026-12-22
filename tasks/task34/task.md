# TASK-34. Проверить TUI вставку текста Windows

Соответствие общему плану — GLOBAL-02.

## Обязательные источники и ограничения

- [Общий план миграции](../../Rune-V2-Migration-Plan-r5.md), [реестр](../../Rune-V2-Migration-Tasks.md), [AGENTS.md](../../AGENTS.md).
- [Старое доработанное дерево OpenCode 1.19.6 taskfix](../../../opencode-desktop-fix-20261123/opencode-1.19.6).
- [Исторический патч completed-turn](../../../opencode-desktop-fix-20261123/opencode-desktop-1.19.6-completed-turn.patch), [его манифест](../../../opencode-desktop-fix-20261123/source-patch-manifest.json), [архив исходной 1.19.6](../../../opencode-desktop-fix-20261123/source-v1.19.6.tar.gz), [полный список отличий taskfix](../../../../Installers/Software/OpenCode/1.19.6-taskfix-subagent-config/Windows-x64/OpenCode-Desktop-1.19.6-Changes.md). Патч касается конкретного исправления завершённого хода; для других функций смотреть соответствующие изменённые исходники V1 и перечень отличий; патчи зависимостей находятся в [patches/](../../../opencode-desktop-fix-20261123/opencode-1.19.6/patches).
- **Старая версия и все её патчи исключительно на чтение. Менять там ничего нельзя**, в том числе конфигурацию, исходники, архивы, установщики, исходники плагинов; не выполнять сборку в старом дереве и не накладывать патчи поверх него.
- Изменения выполнять только в текущем рабочем репозитории V2. Штатные команды и окружение — [Windows-Build-Guide.md](../../Windows-Build-Guide.md). Изучить реально используемые точки входа, необходимые зависимости и применимые проектные AGENTS.md. Испытания через тестовый профиль, mock provider и новые данные; рабочие профиль, сервер, модель, Telegram, чужие процессы не трогать.

## Исходники и материалы

- [../opencode-clipboard-fix-20261112/windows-text-clipboard.mjs](../../../opencode-clipboard-fix-20261112/windows-text-clipboard.mjs)
- [../opencode-clipboard-fix-20261112/RESULT.md](../../../opencode-clipboard-fix-20261112/RESULT.md)
- [packages/tui/src/clipboard.ts](../../packages/tui/src/clipboard.ts)
- [packages/tui/src/component/prompt/index.tsx](../../packages/tui/src/component/prompt/index.tsx)
- [packages/tui/src/config/keybind.ts](../../packages/tui/src/config/keybind.ts)
- [packages/plugin/src/tui/plugin.ts](../../packages/plugin/src/tui/plugin.ts)
- [packages/plugin/src/tui/context.ts](../../packages/plugin/src/tui/context.ts)

## Техническое задание

**Код:** 0 до подтверждения дефекта (1–3 ч проверки, условная адаптация 2–5 ч). **Зависимости:** ENV-01/02.  
**Источник:** [windows-text-clipboard.mjs](../../../opencode-clipboard-fix-20261112/windows-text-clipboard.mjs), [RESULT](../../../opencode-clipboard-fix-20261112/RESULT.md); V2 packages/tui/src/clipboard.ts:13–51, component/prompt/index.tsx:560–582, config/keybind.ts:211, P/tui/plugin.ts:7–11, P/tui/context.ts:468–492. Глобальный tui.json ранее отключал prompt.paste, старая конфигурация не копируется. 
**Работы:** в новом изолированном TUI с native prompt.paste проверить Ctrl+V/Shift+Insert, русские Unicode/emoji, multiline/trailing newline, active editor/focus, изображение, timeout/error, без автоотправки. Проверить фактическую native host clipboard реализацию OpenTUI 0.9.18. При хорошем результате старый workaround не нужен. При отказе портировать только отсутствующее на native setup/keymap.layer/dispatch, bounded readText/abort, сохранить original image fallback. Не изменять установленный пользовательский TUI/буфер без необходимого разрешения.  
**Приёмка GLOBAL-A:** штатная paste функциональность в тестовом TUI, при необходимости source-based minimal port, отсутствие автоотправки и зависания focus.

## Результат и приёмка

Выполнить цикл по AGENTS.md. Исполнитель сам проводит первичную проверку и сборку изменённого компонента, фиксирует diff, фактические команды и доказательства в executor-N.md. Аналитик и тестер самостоятельно записывают analyst-N.md и tester-N.md с вердиктами по критериям. При наличии FAIL вернуть работу исполнителю с полными исходными документами. После PASS исполнителя, аналитика и тестера по текущей редакции отдельный документатор в новой сессии на основе исходного ТЗ, дословных комментариев пользователя и трёх подлинных положительных отчётов оформляет итоговый done.md с подробным описанием, **что и где сделано**, затронутыми файлами, фактическими проверками и ссылками на три отчёта; актуальный полный документ обязателен для завершения. Документатор может записывать только Markdown-документы проекта, исходники менять запрещено. При изменении кода необходим новый полный цикл. Для задач проверки без правок указать, какие функции штатно работают и чем это подтверждено.
