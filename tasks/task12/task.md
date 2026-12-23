# TASK-12. Регрессия готового ответа после сжатия

## Обязательные источники и ограничения

- [Общий план миграции](../../Rune-V2-Migration-Plan-r5.md), [реестр](../../Rune-V2-Migration-Tasks.md), [AGENTS.md](../../AGENTS.md).
- [Старое доработанное дерево OpenCode 1.19.6 taskfix](../../../opencode-desktop-fix-20261123/opencode-1.19.6).
- [Полный список отличий taskfix](../../../../Installers/Software/OpenCode/1.19.6-taskfix-subagent-config/Windows-x64/OpenCode-Desktop-1.19.6-Changes.md). Использовать исходники и материалы, относящиеся к текущей функции; при необходимости обращаться к [архиву V1](../../../opencode-desktop-fix-20261123/source-v1.19.6.tar.gz) и [патчам зависимостей](../../../opencode-desktop-fix-20261123/opencode-1.19.6/patches). [Патч completed-turn](../../../opencode-desktop-fix-20261123/opencode-desktop-1.19.6-completed-turn.patch) и [его манифест](../../../opencode-desktop-fix-20261123/source-patch-manifest.json) относятся к конкретному исправлению завершённого хода.
- **Старая версия и все её патчи исключительно на чтение. Менять там ничего нельзя**, в том числе конфигурацию, исходники, архивы, установщики, исходники плагинов; не выполнять сборку в старом дереве и не накладывать патчи поверх него.
- Изменения выполнять только в текущем рабочем репозитории V2. Штатные команды и окружение — [Windows-Build-Guide.md](../../Windows-Build-Guide.md). Изучить относящиеся к этой функции точки входа, зависимости и применимые проектные инструкции. Предварительное состояние исходников в ТЗ — указатели для проверки; уже работающий штатный механизм сохраняется. Испытания через тестовый профиль, mock provider и новые данные; рабочие профиль, сервер, модель, Telegram, чужие процессы не трогать.

## Состояние исходников

Аналог в коде, регрессия не выполнена. V2 выполняет foreground compaction перед шагом, без дальнейшего обычного model work при no continuation; финальный текст subagent берётся из assistant. Отключение precompute учтено в TASK-08. Проверить старый дефект в native/sync/child вариантах и править только при воспроизведении.

### V1 (только чтение)

- [opencode-1.19.6/packages/opencode/src/session/completed-turn.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/opencode/src/session/completed-turn.ts), строки 4–34
- [opencode-1.19.6/packages/opencode/src/session/prompt.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/opencode/src/session/prompt.ts), строки 1211–1223,1457

### V2 (точки входа)

- [packages/core/src/session/runner/llm.ts](../../packages/core/src/session/runner/llm.ts), строки 333–349,454–461,205–216
- [packages/core/src/session/subagent-completion.ts](../../packages/core/src/session/subagent-completion.ts), строки 25–39

## Техническое задание

**Зависимости:** TASK08/TASK16.

**Работы:** воспроизвести старую причину — готовый ответ последнего turn и последующее плановое сжатие — через штатный V2 normal/sync child/parent. V2 architecture already fore-step compaction. При подтверждении правильного поведения сохранить native path. При отказе локализовать affected terminal admission/compaction; не дублировать уже выданный ответ. Использовать действующие core-тесты compaction/subagent completion и проверенный mock ранее принятых задач.
**Приёмка CORE-B/C:** исходный финальный текст и stop доступны, ровно одна доставка, без лишних model calls. Ошибка, pending tool, manual/overflow не превращаются в ложный final success.

## Критерии из общего плана

Финальный текст и stop остаются дословно, одно завершение без лишнего запроса, ошибочное/ручное/overflow и pending tool не маркируются как готовый ход.

## Результат и приёмка

Выполнить критерии этой задачи по [AGENTS.md](../../AGENTS.md). Использовать штатные проверки и подходящие действующие доказательства; повторять только недоказанные или затронутые изменениями проверки. При отсутствии дефекта достаточно доказанного штатного поведения. Отчёты и итоговый done.md оформляют соответствующие субагенты по общему регламенту.
