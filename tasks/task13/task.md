# TASK-13. Пять сессионных переключателей

## Обязательные источники и ограничения

- [Общий план миграции](../../Rune-V2-Migration-Plan-r5.md), [реестр](../../Rune-V2-Migration-Tasks.md), [AGENTS.md](../../AGENTS.md).
- [Старое доработанное дерево OpenCode 1.19.6 taskfix](../../../opencode-desktop-fix-20261123/opencode-1.19.6).
- [Исторический патч completed-turn](../../../opencode-desktop-fix-20261123/opencode-desktop-1.19.6-completed-turn.patch), [его манифест](../../../opencode-desktop-fix-20261123/source-patch-manifest.json), [архив исходной 1.19.6](../../../opencode-desktop-fix-20261123/source-v1.19.6.tar.gz), [полный список отличий taskfix](../../../../Installers/Software/OpenCode/1.19.6-taskfix-subagent-config/Windows-x64/OpenCode-Desktop-1.19.6-Changes.md). Патч касается конкретного исправления завершённого хода; для других функций смотреть соответствующие изменённые исходники V1 и перечень отличий; патчи зависимостей находятся в [patches/](../../../opencode-desktop-fix-20261123/opencode-1.19.6/patches).
- **Старая версия и все её патчи исключительно на чтение. Менять там ничего нельзя**, в том числе конфигурацию, исходники, архивы, установщики, исходники плагинов; не выполнять сборку в старом дереве и не накладывать патчи поверх него.
- Изменения выполнять только в текущем рабочем репозитории V2. Штатные команды и окружение — [Windows-Build-Guide.md](../../Windows-Build-Guide.md). Изучить реально используемые точки входа, необходимые зависимости и применимые проектные AGENTS.md. Испытания через тестовый профиль, mock provider и новые данные; рабочие профиль, сервер, модель, Telegram, чужие процессы не трогать.

## Состояние исходников

Частично. Autoaccept существует global/project, display detail глобален; нет пяти session overrides с черновиком. Использовать текущие компоненты/toolbar и добавить five icon selectors с утверждённой акцентной полоской, tooltips и сессионным scope, независимыми defaults; background связано с TASK15/16. Не ослаблять native permission/form logic.

### V1 (только чтение)

- [opencode-1.19.6/packages/app/src/components/prompt-input/session-settings.tsx](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/app/src/components/prompt-input/session-settings.tsx), строки 10–12,41–101
- [opencode-1.19.6/packages/app/src/context/settings.tsx](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/app/src/context/settings.tsx), строки 199–214
- [opencode-1.19.6/packages/app/src/context/local.tsx](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/app/src/context/local.tsx), строки 386–461

### V2 (точки входа)

- [packages/desktop/features/timeline-extras/src/auto_accept.rs](../../packages/desktop/features/timeline-extras/src/auto_accept.rs), строки 56–97,107–131
- [packages/desktop/apps/desktop/src/session/timeline/auto_accept.rs](../../packages/desktop/apps/desktop/src/session/timeline/auto_accept.rs), строки 20–61
- [packages/desktop/crates/opencode-runtime/src/detail.rs](../../packages/desktop/crates/opencode-runtime/src/detail.rs), строки 48–50,75–117
- [packages/desktop/apps/desktop/src/shell/view/session/host.rs](../../packages/desktop/apps/desktop/src/shell/view/session/host.rs), строки 98–99
- [packages/desktop/apps/desktop/src/shell/view/composer.rs](../../packages/desktop/apps/desktop/src/shell/view/composer.rs), строки 510–520

## Техническое задание

**Зависимости:** принятый TASK-15 effective API и TASK-16/17. Исполнитель TASK-13 фиксирует общую схему root overlay/session override с учётом исходного ТЗ TASK-14, реализует UI и state binding. TASK-14 после приёмки TASK-13 реализует resolution/invalidation.


1. Сохранить native autoaccept и detail settings и ввести только отсутствующий per-session override с отдельным initial draft; effective values по текущим общим/проектным настройкам. Для background использовать server authoritative TASK15.
2. Реализовать пять иконок по ранее утверждённому макету: разрешения, размышления, shell, edit/write/patch, фоновые субагенты. Размер, расположение и цвет native theme, выделение активного акцентной полоской, без новой подложки, tooltip по наведению и a11y.
3. Переносить в новую сессию только явно изменённые draft overrides. Не заданные значения продолжают использовать текущий глобальный/проектный fallback; не сохранять целиком снимок defaults как явные overrides. Выбор в одной сессии не затрагивает остальные. Привязка к server/project/root ID сохраняется при переключении окон, новые настройки отображаются после подтверждения.
4. При server failure восстановить корректное effective view и явно показать отказ; autoaccept не ослабляет native permission/question policy.

**Приёмка UI-B/CORE-A:** пять кнопок, tooltip/theme/keyboard, две root сессии и два проекта, draft→new, переключение и перезапуск, ошибочный update, effective background/readback и native permission handling.

## Критерии из общего плана

Пять кнопок, независимые родительские сессии, draft→new, разные server/project, ошибочное сохранение, tooltip/accessibility.

## Результат и приёмка

Выполнить цикл по AGENTS.md. Исполнитель сам проводит первичную проверку и сборку изменённого компонента, фиксирует diff, фактические команды и доказательства в executor-N.md. Аналитик и тестер самостоятельно записывают analyst-N.md и tester-N.md с вердиктами по критериям. При наличии FAIL вернуть работу исполнителю с полными исходными документами. После PASS исполнителя, аналитика и тестера по текущей редакции отдельный документатор в новой сессии на основе исходного ТЗ, дословных комментариев пользователя и трёх подлинных положительных отчётов оформляет итоговый done.md с подробным описанием, **что и где сделано**, затронутыми файлами, фактическими проверками и ссылками на три отчёта; актуальный полный документ обязателен для завершения. Документатор может записывать только Markdown-документы проекта, исходники менять запрещено. При изменении кода необходим новый полный цикл. Для задач проверки без правок указать, какие функции штатно работают и чем это подтверждено.
