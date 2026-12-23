# TASK-11. Лимит выходных токенов

## Обязательные источники и ограничения

- [Общий план миграции](../../Rune-V2-Migration-Plan-r5.md), [реестр](../../Rune-V2-Migration-Tasks.md), [AGENTS.md](../../AGENTS.md).
- [Старое доработанное дерево OpenCode 1.19.6 taskfix](../../../opencode-desktop-fix-20261123/opencode-1.19.6).
- [Полный список отличий taskfix](../../../../Installers/Software/OpenCode/1.19.6-taskfix-subagent-config/Windows-x64/OpenCode-Desktop-1.19.6-Changes.md). Использовать исходники и материалы, относящиеся к текущей функции; при необходимости обращаться к [архиву V1](../../../opencode-desktop-fix-20261123/source-v1.19.6.tar.gz) и [патчам зависимостей](../../../opencode-desktop-fix-20261123/opencode-1.19.6/patches).
- **Старая версия и все её патчи исключительно на чтение. Менять там ничего нельзя**, в том числе конфигурацию, исходники, архивы, установщики, исходники плагинов; не выполнять сборку в старом дереве и не накладывать патчи поверх него.
- Изменения выполнять только в текущем рабочем репозитории V2. Штатные команды и окружение — [Windows-Build-Guide.md](../../Windows-Build-Guide.md). Изучить относящиеся к этой функции точки входа, зависимости и применимые проектные инструкции. Предварительное состояние исходников в ТЗ — указатели для проверки; уже работающий штатный механизм сохраняется. Испытания через тестовый профиль, mock provider и новые данные; рабочие профиль, сервер, модель, Telegram, чужие процессы не трогать.

## Состояние исходников

Частично. V2 fallback 32 000, но ceiling 256 000 и учёт headroom, title/generate могут использовать provider defaults. Добавить управляемый OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX и настройку с приоритетом сохранённого значения, default 32 000, уважать меньший cap модели и V2 headroom; фактическое поле запроса после hooks. UI отдельно. Применять к управляемому серверу; отдельные CLI и remote/WSL независимо.

### V1 (только чтение)

- [opencode-1.19.6/packages/opencode/src/provider/transform.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/opencode/src/provider/transform.ts), строки 18,1481–1482
- [opencode-1.19.6/packages/opencode/src/session/llm/request.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/opencode/src/session/llm/request.ts), строки 128
- [opencode-1.19.6/packages/opencode/src/effect/runtime-flags.ts](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/opencode/src/effect/runtime-flags.ts), строки 52

### V2 (точки входа)

- [packages/core/src/session/model-request.ts](../../packages/core/src/session/model-request.ts), строки 62–64,106–114,495–510

## Техническое задание

**Зависимости:** TASK06 guard, API settings.


1. Встроенный V2 default 32 000, env OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX, сохранённый положительный целочисленный override приоритетнее env. Validation и reset, fallback 32 000 при невалидном env.
2. В существующем V2 output calculation уважать smaller model cap, context headroom и эффективное значение после hooks. Установить точную семантику каждого request kind по V1/V2, применять к встроенному серверу, не перезаписывать remote CLI role.
3. Предоставить typed API для будущего UI TASK-32 и согласовать effective output cap + reserve с TASK-06.

**Приёмка CORE-C:** default/override/reset/invalid, разные model caps, title/generate/compaction/primary, точное эффективное поле ограничения выхода на фактическом wire выбранного провайдера (например, max_tokens или max_completion_tokens), конфликт hooks и достаточный reserve. Переиспользовать wire-фикстуру TASK-06; повторять её случаи только там, где новый cap влияет на результат.

## Критерии из общего плана

Невалидное значение, сохранение/сброс, разные модели, request kinds, output cap/reserve при изменяющих hooks.

## Результат и приёмка

Выполнить критерии этой задачи по [AGENTS.md](../../AGENTS.md). Использовать штатные проверки и подходящие действующие доказательства; повторять только недоказанные или затронутые изменениями проверки. При отсутствии дефекта достаточно доказанного штатного поведения. Отчёты и итоговый done.md оформляют соответствующие субагенты по общему регламенту.
