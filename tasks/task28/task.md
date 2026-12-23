# TASK-28. Setup, обновление и восстановление

## Обязательные источники и ограничения

- [Общий план миграции](../../Rune-V2-Migration-Plan-r5.md), [реестр](../../Rune-V2-Migration-Tasks.md), [AGENTS.md](../../AGENTS.md).
- [Старое доработанное дерево OpenCode 1.19.6 taskfix](../../../opencode-desktop-fix-20261123/opencode-1.19.6).
- [Полный список отличий taskfix](../../../../Installers/Software/OpenCode/1.19.6-taskfix-subagent-config/Windows-x64/OpenCode-Desktop-1.19.6-Changes.md). Использовать исходники и материалы, относящиеся к текущей функции; при необходимости обращаться к [архиву V1](../../../opencode-desktop-fix-20261123/source-v1.19.6.tar.gz) и [патчам зависимостей](../../../opencode-desktop-fix-20261123/opencode-1.19.6/patches).
- **Старая версия и все её патчи исключительно на чтение. Менять там ничего нельзя**, в том числе конфигурацию, исходники, архивы, установщики, исходники плагинов; не выполнять сборку в старом дереве и не накладывать патчи поверх него.
- Изменения выполнять только в текущем рабочем репозитории V2. Штатные команды и окружение — [Windows-Build-Guide.md](../../Windows-Build-Guide.md). Изучить относящиеся к этой функции точки входа, зависимости и применимые проектные инструкции. Предварительное состояние исходников в ТЗ — указатели для проверки; уже работающий штатный механизм сохраняется. Испытания через тестовый профиль, mock provider и новые данные; рабочие профиль, сервер, модель, Telegram, чужие процессы не трогать.

## Состояние исходников

Частично; обнаружен конкретный пробел транзакции. Native setup использует archive staging, setup/InstallLock, swap, fallback in-place, rollback при failed placement/receipt. Однако swap удаляет old (452) до register/finish (247–258), очистка не проверяет все return codes, electron migration рассчитана на официальный legacy layout и часть cleanup best effort. Нельзя считать эквивалентом гарантий taskfix. Переиспользовать проверенный native unpack/swap только с transaction commit после registration/shortcuts/ACL/hash/known-old retirement; при ошибке восстанавливать проверенную старую сборку. Сопоставить existing versioned launcher/known manifests. Native user-only (main:1–2), V1 имеет both scope; установить применимость второго scope до решения, не добавлять UAC без разрешения. Полный native and quiet test only isolated. No old profile migration/delete. Политика updater должна исключать замену taskfix официальным feed; build identity и publication ACL.

### V1 (только чтение)

- [installer/Setup.nsi](../../../opencode-desktop-fix-20261123/installer/Setup.nsi), строки 16,50–52,138–146
- [installer/SetupTransaction.cs](../../../opencode-desktop-fix-20261123/installer/SetupTransaction.cs), строки 221–224,572,621–631,660–676
- [installer/VersionedSetup.cs](../../../opencode-desktop-fix-20261123/installer/VersionedSetup.cs), строки 196–224,366–394,443–520,623–630
- [installer/check-versioned.ps1](../../../opencode-desktop-fix-20261123/installer/check-versioned.ps1), строки 161–203,312–322,458

### V2 (точки входа)

- [packages/desktop/apps/installer/src/main.rs](../../packages/desktop/apps/installer/src/main.rs), строки 1–34
- [packages/desktop/apps/installer/src/install.rs](../../packages/desktop/apps/installer/src/install.rs), строки 172–262,357–455,491–568
- [packages/desktop/crates/win-install/src/win/mod.rs](../../packages/desktop/crates/win-install/src/win/mod.rs), строки 48–83
- [packages/desktop/crates/win-install/src/win/electron.rs](../../packages/desktop/crates/win-install/src/win/electron.rs), строки 74–108,251–294,332–369
- [packages/desktop/features/updater/src/windows.rs](../../packages/desktop/features/updater/src/windows.rs), строки 7–13,56–75

## Техническое задание

**Зависимости:** TASK-29/30, TASK-26, TASK-27 build identity и проверенный тестовый payload актуальной редакции. Итоговый релизный payload и публикация TASK-36 не являются предварительными зависимостями.


1. Сопоставить existing V1 versioned launcher/known release manifests и native Rune archive/staging/InstallLock/swap. Зафиксировать обычную user install scope; если нужен второй scope, явно определить ветку и согласовать UAC перед запуском. Переиспользовать доказанные реализации и тесты с минимальной адаптацией к новому payload. 
2. До изменения install root проверить archive, manifest, hash, допустимую длину путей, canonical paths и отсутствие reparse/ADS/неизвестных объектов. Комплект versioned identity включает только свой executable/CLI и известные release files, данные вне install root.
3. Исправить обнаруженный native пробел (old удаляется до register/finish) — retain old до commit полного регистрационного и файлового состояния. Атомарный swap/activation, регистрация/ярлыки, права и проверка доступа, cleanup известных предыдущих payload после commit; при ошибке восстановить прежние verified files/registry/links. Обработать блокировки (app.asar/native DLL/exe), диск, конкурентные вызовы, отказ cleanup/startup, аварийное прерывание и повтор через журнал. Успех только при одном установленном known binary release, старые пользовательские данные не импортируются и сохраняются.
4. Пакет/обновление 2.6.4-taskfix с metadata и approved icon; встроенный updater не должен молча менять выпуск на официальный. Установить effective channel policy и подписывание по согласованию, не отключать security checks ради теста.
5. Проверить wizard/quiet install/update/remove и rollback только в собственной тестовой области с изолированной регистрацией. До запуска подтвердить по исходникам, что тестовые product ID, URL-схема, ярлыки и registry не затрагивают рабочий OpenCode; параметр --dir сам по себе не изолирует регистрацию. Проверить и устранить применимый риск hand_back_legacy_scheme/hand_back_opencode (win-install/src/win/mod.rs) для тестового и нового независимого продукта. Использовать штатный механизм test build identity и собственные тестовые объекты; не менять настройки/реестр/файлы рабочей установки. Если безопасный штатный тест невозможен, сообщить конкретный блокер, не запускать Setup поверх рабочего приложения.

**Приёмка SYSTEM-A:** применимые сценарии из исходного installer/check-versioned.ps1 и фактических ветвей нативного Setup, failure/rollback/interrupt, lock/permission/ACL, true full wizard/quiet, fresh/update/remove, unknown files, path length, hash, один известный установленный payload после success, protected old profile unchanged. Реальная распаковка тестового Setup совпадает с проверенным тестовым payload. Для окончательного Setup, включая опубликованный при разрешённой публикации, тот же критерий проверяется в TASK-36. Согласование требуется только для дополнительной области или реального вызова UAC; обычные проверки уже разрешённой тестовой области идут по общему циклу.

## Критерии из общего плана

Проверки исторических сценариев, применимых к фактической двоичной установке V2: fresh/upgrade/remove/rollback, locked app.asar/CLI/DLL, reparse/ADS/unknown, short path, disk/registry/shortcut failure, concurrent/interrupt/retry, effective ordinary user ACL, один выпуск после успешного commit, сохранность старых данных без импорта.

## Результат и приёмка

Выполнить критерии этой задачи по [AGENTS.md](../../AGENTS.md). Использовать штатные проверки и подходящие действующие доказательства; повторять только недоказанные или затронутые изменениями проверки. При отсутствии дефекта достаточно доказанного штатного поведения. Отчёты и итоговый done.md оформляют соответствующие субагенты по общему регламенту.
