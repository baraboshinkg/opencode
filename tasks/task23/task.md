# TASK-23. Выбор способа открытия ссылок на файлы

## Обязательные источники и ограничения

- [Общий план миграции](../../Rune-V2-Migration-Plan-r5.md), [реестр](../../Rune-V2-Migration-Tasks.md), [AGENTS.md](../../AGENTS.md).
- [Старое доработанное дерево OpenCode 1.19.6 taskfix](../../../opencode-desktop-fix-20261123/opencode-1.19.6).
- [Полный список отличий taskfix](../../../../Installers/Software/OpenCode/1.19.6-taskfix-subagent-config/Windows-x64/OpenCode-Desktop-1.19.6-Changes.md). Использовать исходники и материалы, относящиеся к текущей функции; при необходимости обращаться к [архиву V1](../../../opencode-desktop-fix-20261123/source-v1.19.6.tar.gz) и [патчам зависимостей](../../../opencode-desktop-fix-20261123/opencode-1.19.6/patches).
- **Старая версия и все её патчи исключительно на чтение. Менять там ничего нельзя**, в том числе конфигурацию, исходники, архивы, установщики, исходники плагинов; не выполнять сборку в старом дереве и не накладывать патчи поверх него.
- Изменения выполнять только в текущем рабочем репозитории V2. Штатные команды и окружение — [Windows-Build-Guide.md](../../Windows-Build-Guide.md). Изучить относящиеся к этой функции точки входа, зависимости и применимые проектные инструкции. Предварительное состояние исходников в ТЗ — указатели для проверки; уже работающий штатный механизм сохраняется. Испытания через тестовый профиль, mock provider и новые данные; рабочие профиль, сервер, модель, Telegram, чужие процессы не трогать.

## Состояние исходников

Частично. Native resolver relative/file URI, FileLinks Mode SidePanel/FileManager, open_in. Нужен утверждённый компактный выбор «В OpenCode»/«Во внешней программе», Esc и внешний полноценный проверенный path; переиспользовать secure resolver, отдельная проверка remote/WSL.

### V1 (только чтение)

- [opencode-1.19.6/packages/app/src/pages/session/document-links.tsx](../../../opencode-desktop-fix-20261123/opencode-1.19.6/packages/app/src/pages/session/document-links.tsx), строки 69–102

### V2 (точки входа)

- [packages/desktop/features/files/src/links.rs](../../packages/desktop/features/files/src/links.rs), строки 57–141,162–210
- [packages/desktop/features/files/src/links/file.rs](../../packages/desktop/features/files/src/links/file.rs), строки 49–105
- [packages/desktop/apps/desktop/src/workspace/system/open_in.rs](../../packages/desktop/apps/desktop/src/workspace/system/open_in.rs), строки 184–196,336–374
- [packages/desktop/features/settings/src/prefs.rs](../../packages/desktop/features/settings/src/prefs.rs), строки 136–160

## Техническое задание

**Работы:** переиспользовать native secure resolver relative/file URI и штатный launcher. Компактный утверждённый диалог: путь/имя, варианты «В OpenCode», «Во внешней программе», «Отмена», Esc; передавать внешней программе полный локальный проверенный path. Не считать удалённый или WSL path локальным; сохранить native supported remote behavior либо корректный отказ. Нативные web links используют штатный путь.  
**Приёмка UI-B:** relative от cwd новой сессии, valid absolute/Unicode/пробелы, absent и denied, UNC/remote/WSL через безопасные локальные фикстуры и штатный supported result/отказ, без подключения к реальным удалённым системам, отмена/Esc, external actual full path, окно компактно соответствует утверждённому виду.

## Критерии из общего плана

Локальные/relative/path Unicode, отсутствующий файл, UNC/remote/WSL, отказ, внешний вызов с полным path, web-link native.

## Результат и приёмка

Выполнить критерии этой задачи по [AGENTS.md](../../AGENTS.md). Использовать штатные проверки и подходящие действующие доказательства; повторять только недоказанные или затронутые изменениями проверки. При отсутствии дефекта достаточно доказанного штатного поведения. Отчёты и итоговый done.md оформляют соответствующие субагенты по общему регламенту.
