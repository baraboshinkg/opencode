# TASK-27. Метка выпуска и иконка

## Обязательные источники и ограничения

- [Общий план миграции](../../Rune-V2-Migration-Plan-r5.md), [реестр](../../Rune-V2-Migration-Tasks.md), [AGENTS.md](../../AGENTS.md).
- [Старое доработанное дерево OpenCode 1.19.6 taskfix](../../../opencode-desktop-fix-20261123/opencode-1.19.6).
- [Полный список отличий taskfix](../../../../Installers/Software/OpenCode/1.19.6-taskfix-subagent-config/Windows-x64/OpenCode-Desktop-1.19.6-Changes.md). Использовать исходники и материалы, относящиеся к текущей функции; при необходимости обращаться к [архиву V1](../../../opencode-desktop-fix-20261123/source-v1.19.6.tar.gz) и [патчам зависимостей](../../../opencode-desktop-fix-20261123/opencode-1.19.6/patches).
- **Старая версия и все её патчи исключительно на чтение. Менять там ничего нельзя**, в том числе конфигурацию, исходники, архивы, установщики, исходники плагинов; не выполнять сборку в старом дереве и не накладывать патчи поверх него.
- Изменения выполнять только в текущем рабочем репозитории V2. Штатные команды и окружение — [Windows-Build-Guide.md](../../Windows-Build-Guide.md). Изучить относящиеся к этой функции точки входа, зависимости и применимые проектные инструкции. Предварительное состояние исходников в ТЗ — указатели для проверки; уже работающий штатный механизм сохраняется. Испытания через тестовый профиль, mock provider и новые данные; рабочие профиль, сервер, модель, Telegram, чужие процессы не трогать.

## Состояние исходников

Частично. Native GUI base version, PE icon и commit, метки времени Setup в GUI нет. Добавить timestamp один раз при сборке Setup по Москве и показать в скобках после версии реально запущенного binary; использовать утверждённую иконку при отличии.

### V1 (только чтение)

- [opencode-1.19.6/packages/desktop/src/renderer/index.tsx](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/desktop/src/renderer/index.tsx), строки 182–183
- [opencode-1.19.6/packages/app/src/components/dialog-settings.tsx](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/app/src/components/dialog-settings.tsx), строки 80

### V2 (точки входа)

- [packages/desktop/features/settings/src/pages/about.rs](../../packages/desktop/features/settings/src/pages/about.rs), строки 71–93
- [packages/desktop/features/settings/src/host/config.rs](../../packages/desktop/features/settings/src/host/config.rs), строки 1–31
- [packages/desktop/apps/desktop/build.rs](../../packages/desktop/apps/desktop/build.rs), строки 20–23,112–118,159–192

## Техническое задание

**Зависимости:** принятый TASK-29 (ENV-01). На TASK-27 зафиксировать contract build timestamp/manifest с учётом исходного ТЗ TASK-28. TASK-28 использует принятый контракт при сборке проверяемого payload.

**Работы:** на финальном reproducible build формировать timestamp один раз (дата и время сборки Setup по Москве), проставить в immutable release identity клиента. В настройках рядом с 2.6.4 отобразить метку в скобках, по фактически запущенному executable, а не текущему целевому пути. Нативные icon resources сверить с утверждённой иконкой; заменить несовпадающий ресурс при необходимости.  
**Приёмка SYSTEM-A:** проверка двух различимых test build stamps в реально запущенных тестовых клиентах/штатном build identity, About соответствует каждому; не собирать два полных Setup только ради этой проверки, PE/start menu/tray icon, dev без отметки только базовая версия. Hash payload относится к тому же build.

## Критерии из общего плана

Build A/B в packaged About, native PE/start menu/tray icon, отсутствие метки в dev.

## Результат и приёмка

Выполнить критерии этой задачи по [AGENTS.md](../../AGENTS.md). Использовать штатные проверки и подходящие действующие доказательства; повторять только недоказанные или затронутые изменениями проверки. При отсутствии дефекта достаточно доказанного штатного поведения. Отчёты и итоговый done.md оформляют соответствующие субагенты по общему регламенту.
