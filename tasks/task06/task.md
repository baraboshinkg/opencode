# TASK-06. Стабильный контекст, ссылки на материалы и пределы запроса

## Обязательные источники и ограничения

- [Общий план миграции](../../Rune-V2-Migration-Plan-r5.md), [реестр](../../Rune-V2-Migration-Tasks.md), [AGENTS.md](../../AGENTS.md).
- [Старое доработанное дерево OpenCode 1.19.6 taskfix](../../../opencode-desktop-fix-20261123/opencode-1.19.6).
- [Полный список отличий taskfix](../../../../Installers/Software/OpenCode/1.19.6-taskfix-subagent-config/Windows-x64/OpenCode-Desktop-1.19.6-Changes.md). Использовать исходники и материалы, относящиеся к текущей функции; при необходимости обращаться к [архиву V1](../../../opencode-desktop-fix-20261123/source-v1.19.6.tar.gz) и [патчам зависимостей](../../../opencode-desktop-fix-20261123/opencode-1.19.6/patches). [Патч completed-turn](../../../opencode-desktop-fix-20261123/opencode-desktop-1.19.6-completed-turn.patch) и [его манифест](../../../opencode-desktop-fix-20261123/source-patch-manifest.json) относятся к конкретному исправлению завершённого хода.
- **Старая версия и все её патчи исключительно на чтение. Менять там ничего нельзя**, в том числе конфигурацию, исходники, архивы, установщики, исходники плагинов; не выполнять сборку в старом дереве и не накладывать патчи поверх него.
- Изменения выполнять только в текущем рабочем репозитории V2. Штатные команды и окружение — [Windows-Build-Guide.md](../../Windows-Build-Guide.md). Изучить относящиеся к этой функции точки входа, зависимости и применимые проектные инструкции. Предварительное состояние исходников в ТЗ — указатели для проверки; уже работающий штатный механизм сохраняется. Испытания через тестовый профиль, mock provider и новые данные; рабочие профиль, сервер, модель, Telegram, чужие процессы не трогать.

## Состояние исходников

Частично. В V2 checkpoint/keepID сохраняют недавний контекст и оценка учитывает последние measured tokens/новые tool results. Добавить стабильные ссылки на важные материалы с закреплением до следующего successful checkpoint и консервативную проверку подготовленного запроса возле жёсткого предела с эффективным output reserve после hooks. Использовать текущую историю/blob storage для новых сессий; ограниченный блок ссылок, без повторного копирования всей истории.

### V1 (только чтение)

- [opencode-1.19.6/packages/opencode/src/session/prompt.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/opencode/src/session/prompt.ts), строки 1111–1146
- [opencode-1.19.6/packages/opencode/src/session/compaction-materials.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/opencode/src/session/compaction-materials.ts), строки 6–12,59–106,118–174
- [opencode-1.19.6/packages/opencode/src/session/overflow.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/opencode/src/session/overflow.ts), строки 39–90
- [opencode-1.19.6/packages/opencode/src/session/llm.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/opencode/src/session/llm.ts), строки 122–124

### V2 (точки входа)

- [packages/core/src/session/history.ts](../../packages/core/src/session/history.ts), строки 296–303
- [packages/core/src/session/compaction.ts](../../packages/core/src/session/compaction.ts), строки 1200–1213,1323–1367,1448–1464
- [packages/core/src/session/context.ts](../../packages/core/src/session/context.ts), строки 89–92
- [packages/core/src/session/runner/llm.ts](../../packages/core/src/session/runner/llm.ts), строки 333–349

## Техническое задание

**Зависимости:** TASK-29–31. С учётом исходных ТЗ TASK-07/08/11 исполнитель фиксирует общий контракт history/checkpoint/materials и guard/reserve. На этом шаге использовать и проверить действующий V2 reserve; будущий управляемый cap подключается и проверяется TASK-11.


1. Проследить V2 checkpoint/keepID/history и фактическую подготовку request, зафиксировать неизменяемые части cache prefix на обычных шагах.
2. При успешном checkpoint закрепить минимальный набор доказанных ссылок/идентификаторов важного материала и оригинальных пользовательских данных на существующую history/blob систему текущей сессии. Новый блок стабилен до следующего successful checkpoint, доступен после перезапуска той же тестовой сессии V2; исходные bytes остаются доступными. Дедуплицировать только точные ссылки, ограничить служебный блок без потери оригиналов.
3. Переиспользовать V2 estimator и measured prompt numbers. Добавить только необходимый guard около жёсткой границы фактически подготовленного запроса, учитывающий UTF-8 bytes и output reserve после всех релевантных hooks. Зафиксировать точку применения для TASK-11 в отчёте; TASK-11 использует этот контракт при подключении управляемого cap. Невалидная оценка не разрешает бесконечные retries или отправку заведомо переполненного payload.
4. Исключить доказанные лишние преобразования уже отправленной истории; сохранить обязательную штатную сериализацию запроса и его изменившейся части. При failed compaction не публиковать изменённый checkpoint и не портить исходные материалы.

**Приёмка CORE-C:** одинаковый mock sequence, два сжатия, restart новой сессии, сравнение стабильного уже отправленного byte-exact префикса при обычных шагах без изменения настроек, медиа-бюджета или успешного checkpoint, ссылки на материалы, pending tool pairs, actual request body и reserve при near-limit/hook. Сохранность оригинала и корректная ошибка overflow.

## Критерии из общего плана

Два сжатия, рестарт новой сессии, byte-exact префикс, pending tools, near-limit bytes и фактическое поле ограничения выходных токенов выбранного провайдера, ошибки/hooks.

## Результат и приёмка

Выполнить критерии этой задачи по [AGENTS.md](../../AGENTS.md). Использовать штатные проверки и подходящие действующие доказательства; повторять только недоказанные или затронутые изменениями проверки. При отсутствии дефекта достаточно доказанного штатного поведения. Отчёты и итоговый done.md оформляют соответствующие субагенты по общему регламенту.
