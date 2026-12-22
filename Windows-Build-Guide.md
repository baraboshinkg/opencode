# Сборка OpenCode 2.6.4 (Rune + сервер V2) под Windows x64

Руководство для репозитория OpenCode, ветка migrate-from-1.9.6. Порядок проверен на Windows 10 x64 при подготовке контрольной сборки от 20.12.2026.

## 1. Состав и исходники

| Компонент | Исходники | Результат |
| --- | --- | --- |
| Нативный интерфейс Rune | packages/desktop/apps/desktop, desktop-library, desktop-thin | opencode-desktop.exe и opencode-desktop.dll |
| Браузерный Rune | packages/desktop/apps/web | HTML, JS, WebAssembly, локализации и ресурсы |
| CLI и сервер V2 | packages/cli, packages/server, packages/core | opencode.exe со встроенным Web-интерфейсом |
| Терминал | packages/desktop/crates/terminal, Ghostty VT | Нативная статическая библиотека и WebAssembly-модуль |
| Установщик | packages/desktop/apps/installer | ZIP, TAR.ZST и Setup.exe с TAR.ZST внутри |

Порядок полной сборки:

1. Подготовить Rust, Bun, wasm-bindgen, MSVC и кэши.
2. Собрать браузерный Rune.
3. Собрать CLI со встроенными ресурсами браузерного Rune.
4. Собрать нативный Rune и упаковать его вместе с локальным CLI.
5. Распаковать и проверить оба архива и содержимое Setup.

Нативную сборку можно выполнить отдельно перед Web-сборкой с параметром -StageOnly. Это позволяет проверить компилятор, линковщик и терминал и использовать готовые результаты при последующей упаковке.

| Источник | Зафиксированная версия |
| --- | --- |
| OpenCode 2.6.4 | a448ad5c1c124f63b3395a2099a9f19269282247 |
| Коммит ветки с документами миграции | 32ce9c124e7866e3d9f2a800094f240ddf9b1f58 |
| Rune | 0762f0724dee1661040455f44d7d7178e71410d8 |
| Psychoscript | 8e22e3f360341c831c7483b6fa3589da310fd180 |
| Ghostty VT | 83fb95624b0439ee660c2679b43b38c8b63769cd (1.4.0-main+83fb956) |

Источники версий — [package.json](package.json), [Cargo.toml](packages/desktop/Cargo.toml), [Cargo.lock](packages/desktop/Cargo.lock), [rust-toolchain.toml](packages/desktop/rust-toolchain.toml) и [build_support.rs](packages/desktop/crates/terminal/build_support.rs).

| Lock-файл | SHA-256 |
| --- | --- |
| bun.lock | F196288F0346F8BCCBF5E8D83ADD0EB912223A054ED16CACCAF43108A6361011 |
| packages/desktop/Cargo.lock | 6480E1AA281702CEC6C4740CE9E9C9548B28761F38590194745229723764A1E9 |

При обновлении исходников проверяйте версии и lock-файлы заново. Приведённые суммы относятся к описанной контрольной сборке.

## 2. Необходимые инструменты

| Инструмент | Версия |
| --- | --- |
| PowerShell | 7.6.6 |
| Rust / Cargo | 1.99.1, x86_64-pc-windows-msvc |
| Rustfmt, Clippy | Для toolchain 1.99.1 |
| Цель Rust WebAssembly | wasm32-unknown-unknown |
| Bun | 1.4.4, Windows x64 |
| wasm-bindgen-cli | 0.2.129 (точное соответствие Cargo.lock) |
| Zig | 0.17.0, Windows x64 |
| MSVC | 14.51.36231, Visual Studio 2026 |
| Windows SDK | 10.0.26100.0 |
| bsdtar | 3.8.9, libarchive 3.8.9, libzstd 1.5.7 (MSYS2 UCRT64) |
| Git, curl | Установленные Windows-инструменты для загрузки зависимостей |
| ripgrep | 16.0.0, включается штатным скриптом CLI |

На текущем компьютере установлены Visual Studio Build Tools 2026 и Visual Studio Community 2026. Сборщик MSVC и Windows SDK доступны. Для нового компьютера нужны соответствующие компоненты C++ x64 и Windows SDK.

Системный %SystemRoot%\System32\tar.exe версии 3.5.2 на этом ПК не поддерживает параметр zstd:threads, используемый при упаковке. Для создания TAR.ZST использован установленный MSYS2 C:\msys64\ucrt64\bin\bsdtar.exe 3.8.9. Скрипту [package.ps1](packages/desktop/apps/installer/scripts/package.ps1) добавлен необязательный последний параметр -Tar. По умолчанию остаётся выбор системного tar, для данной конфигурации передаётся совместимый bsdtar.

## 3. Локальное окружение и установка инструментов

Для текущих задач миграции среда уже подготовлена. Команды установки, загрузки и восстановления зависимостей ниже относятся к первичному развёртыванию. При повторной сборке используйте существующие инструменты и локальные кэши. В оболочке сборки задайте `$env:CARGO_NET_OFFLINE = 'true'`. При отсутствии зависимости сообщите точный блокер, загрузки выполняются только по отдельному согласованию.

Команды выполняются в PowerShell 7. Запускайте их в отдельном процессе оболочки, открытом в корне репозитория. Переменные действуют в рамках этого процесса и его дочерних процессов.

Рабочий каталог этого компьютера — D:\SysAdmin\AgentTools\Projects\opencode-2.х\ (последняя буква в имени кириллическая). Для общего случая путь вычисляется из текущего каталога.

~~~powershell
$ErrorActionPreference = 'Stop'
$repo = (Get-Location).Path
$desktop = Join-Path $repo 'packages\desktop'
$base = Join-Path $repo 'target\migration-baseline'
$tools = Join-Path $base 'tools'
$ghost = Join-Path $base 'ghostty-cache'
if (!(Test-Path -LiteralPath (Join-Path $desktop 'Cargo.lock'))) {
    throw 'Откройте PowerShell в корне репозитория OpenCode'
}
New-Item -ItemType Directory -Force $base, $tools, $ghost | Out-Null
~~~

Контрольные сборки, временные файлы и кэши размещаются в target/migration-baseline. При повторной сборке сохраняйте кэши Cargo, Bun и Ghostty. Выходные каталоги каждого запуска задаются отдельно. Скрипты CLI и упаковки самостоятельно удаляют прежнее содержимое своего выходного каталога или stage, поэтому им следует передавать только предназначенный для новой сборки путь.

### 3.1. Сетевой маршрут

На текущем компьютере используется локальный HTTP-прокси Xray http://127.0.0.1:10809. Для другой машины задайте утверждённый адрес прокси. Настройка распространяется только на сборочную оболочку.

~~~powershell
$proxy = 'http://127.0.0.1:10809'
$env:HTTP_PROXY = $proxy
$env:HTTPS_PROXY = $proxy
$env:ALL_PROXY = $proxy
$env:NO_PROXY = 'localhost,127.0.0.1,::1'
$env:CARGO_HTTP_PROXY = $proxy
$env:GIT_CONFIG_COUNT = '1'
$env:GIT_CONFIG_KEY_0 = 'http.proxy'
$env:GIT_CONFIG_VALUE_0 = $proxy
$env:GIT_TERMINAL_PROMPT = '0'
$env:GCM_INTERACTIVE = 'never'
~~~

### 3.2. Rust, Bun и wasm-bindgen

Установка нужной версии Rust в существующую среду Rustup:

~~~powershell
rustup toolchain install 1.99.1 --no-self-update --profile minimal --component rustfmt --component clippy --target wasm32-unknown-unknown
if ($LASTEXITCODE) { throw 'Rustup install failed' }
rustup run 1.99.1 rustc --version
rustup run 1.99.1 cargo --version
rustup target list --toolchain 1.99.1 --installed
rustup component list --toolchain 1.99.1 --installed
~~~

Выбор toolchain через RUSTUP_TOOLCHAIN позволяет оставить глобальную версию прежней. При первичном прогоне Rustup автоматически обновил себя с 1.29.3 до 1.29.4. В воспроизводимой команде выше это отключено параметром --no-self-update.

Для wasm-bindgen подходит готовый официальный архив из релиза 0.2.129. Его SHA-256 — 79E348C169D0C10C0B287647F1E753D0985353CA96800BC29BE8F4261BAF13E6. В контрольной сборке использован готовый архив и он распакован в target/migration-baseline/tools.

~~~powershell
$tar = 'C:\msys64\ucrt64\bin\bsdtar.exe'
$wasmBin = Join-Path $tools 'wasm-bindgen-0.2.129-x86_64-pc-windows-msvc'
$archive = Join-Path $tools 'wasm-bindgen-0.2.129-x86_64-pc-windows-msvc.tar.gz'
if (!(Test-Path -LiteralPath $archive)) {
    & curl.exe --fail --location --proxy $proxy --noproxy $env:NO_PROXY --output $archive 'https://github.com/wasm-bindgen/wasm-bindgen/releases/download/0.2.129/wasm-bindgen-0.2.129-x86_64-pc-windows-msvc.tar.gz'
    if ($LASTEXITCODE) { throw 'Download failed' }
}
if ((Get-FileHash -LiteralPath $archive).Hash -ne '79E348C169D0C10C0B287647F1E753D0985353CA96800BC29BE8F4261BAF13E6') {
    throw 'wasm-bindgen archive hash mismatch'
}
if (!(Test-Path -LiteralPath $wasmBin)) {
    & $tar -xf $archive -C $tools
    if ($LASTEXITCODE) { throw 'Extraction failed' }
}

# Сначала используйте Bun из PATH, затем проверенную копию текущей среды.
$bunCommand = Get-Command bun -CommandType Application -ErrorAction SilentlyContinue
if ($bunCommand) {
    $bun = $bunCommand.Source
} else {
    $bun = Join-Path (Split-Path -Parent $repo) 'opencode-compaction-build-20261123\bun-windows-x64\bun.exe'
    if (!(Test-Path -LiteralPath $bun -PathType Leaf)) { throw 'Bun 1.4.4 не найден' }
}
$env:PATH = "$wasmBin;$(Split-Path -Parent $bun);$(Join-Path $env:USERPROFILE '.cargo\bin');" + $env:PATH
if ((& $bun --version) -ne '1.4.4') { throw 'Нужен Bun 1.4.4' }
if ((& wasm-bindgen --version) -ne 'wasm-bindgen 0.2.129') { throw 'Нужен wasm-bindgen 0.2.129' }
& $tar --version
~~~

Альтернативный штатный метод получения wasm-bindgen той же версии — cargo +1.99.1 install wasm-bindgen-cli --version 0.2.129 --locked --root <выделенный каталог>.

### 3.3. Кэши, версия и изоляция профиля

~~~powershell
$env:RUSTUP_HOME = Join-Path $env:USERPROFILE '.rustup'
$env:RUSTUP_TOOLCHAIN = '1.99.1-x86_64-pc-windows-msvc'
$env:CARGO_HOME = Join-Path $base 'cargo-home'
$env:CARGO_TARGET_DIR = Join-Path $base 'cargo-target'
$env:CARGO_BUILD_JOBS = '2'
$env:CARGO_INCREMENTAL = '0'
$env:CARGO_TERM_COLOR = 'never'
$env:CARGO_HTTP_TIMEOUT = '90'
$env:CARGO_NET_RETRY = '2'
$env:BUN_INSTALL_CACHE_DIR = Join-Path $base 'bun-cache'
$env:BUN_INSTALL = Join-Path $base 'bun-home'
$env:TEMP = Join-Path $base 'tmp'
$env:TMP = $env:TEMP
$env:HUSKY = '0'
$env:CI = '1'

$env:OPENCODE_VERSION = '2.6.4'
$env:OPENCODE_CHANNEL = 'local'
$env:OPENCODE_RUNE_VERSION = '2.6.4'
$env:OPENCODE_RUNE_BUILD_CHANNEL = 'local'
$env:RUNE_DIRS_ROOT = Join-Path $base 'runtime\rune'
$env:OPENCODE_TEST_HOME = Join-Path $base 'runtime\home'
$env:XDG_CONFIG_HOME = Join-Path $base 'runtime\config'
$env:XDG_DATA_HOME = Join-Path $base 'runtime\data'
$env:XDG_STATE_HOME = Join-Path $base 'runtime\state'
$env:XDG_CACHE_HOME = Join-Path $base 'runtime\cache'
$env:OPENCODE_DB = Join-Path $env:XDG_DATA_HOME 'opencode.db'
$env:OPENCODE_DISABLE_MODELS_FETCH = '1'
$env:OPENCODE_CONFIG_PROJECT_DISABLE = '1'
$env:OPENCODE_DISABLE_CLAUDE_CODE = '1'
$env:OPENCODE_SIMULATE = '1'
New-Item -ItemType Directory -Force $env:CARGO_HOME, $env:BUN_INSTALL_CACHE_DIR, $env:TEMP | Out-Null
~~~

Используйте локальный канал local для контроля миграции. Режим local имеет отдельную идентичность приложения. Настройки пользовательского OpenCode и рабочую базу сессий к этому запуску подключать не требуется. Для запуска тестовых клиентов дополнительно задавайте уникальный корень профиля и отдельный сервер на loopback.

## 4. Восстановление зависимостей

Из корня монорепозитория:

~~~powershell
Set-Location -LiteralPath $repo
& $bun install --frozen-lockfile --cache-dir $env:BUN_INSTALL_CACHE_DIR
if ($LASTEXITCODE) { throw 'Bun install failed' }
~~~

При повторной сборке можно использовать ранее заполненный локальный кэш. Для первичной сборки было переиспользовано 634 совпадающих каталога пакетов из предыдущего кэша с проверкой имени и версии. Недостающие зависимости загрузились через прокси. Bun установил 975 пакетов за 116,31 с с сохранением lock-файла. Не добавляйте автоматически разрешение на выполнение заблокированных Bun lifecycle-скриптов.

Затем из каталога Rust workspace:

~~~powershell
Set-Location -LiteralPath $desktop
cargo +1.99.1 fetch --locked --target x86_64-pc-windows-msvc --target wasm32-unknown-unknown
if ($LASTEXITCODE) { throw 'Cargo fetch failed' }
~~~

Web-сборщик также компилирует отдельные workspace Rune CLI, Mermaid, Spell и Terminal Wasm. При первой сборке им могут понадобиться дополнительные зависимости из собственных lock-файлов. При отдельно согласованной первоначальной загрузке используйте утверждённый прокси. Повторные сборки и упаковку с подготовленным кэшем выполняйте с CARGO_NET_OFFLINE=true.

Команды Cargo запускаются из packages/desktop, как требуется в [AGENTS.md](AGENTS.md) и [desktop/AGENTS.md](packages/desktop/AGENTS.md).

### 4.1. Подготовка Ghostty VT и Zig

Нативный терминал использует закреплённые версии Zig и Ghostty. Их загрузка и кэширование реализованы в [build.rs](packages/desktop/crates/terminal/build.rs) и [build_support.rs](packages/desktop/crates/terminal/build_support.rs).

| Архив | Источник | SHA-256 |
| --- | --- | --- |
| Zig 0.17.0 x64 Windows | https://ziglang.org/download/0.17.0/zig-x86_64-windows-0.17.0.zip | b5663f69581dcf391293fbf16c06cb80d81d806545ce618b4d0bab7f0eb8c428 |
| Ghostty VT | https://tip.files.ghostty.org/83fb95624b0439ee660c2679b43b38c8b63769cd/libghostty-vt-source.tar.gz | ed57ae9b95581c88f2614e976c1d3f146c02d443a3c26139200eb9de6e645eb4 |

Задайте собственный каталог Ghostty до запуска Cargo, чтобы не использовать автоматический общий кэш приложения.

При повторной сборке проверяйте артефакты Ghostty для конкретной архитектуры и закреплённой версии. Для неизменённого нативного baseline штатная переменная `GHOSTTY_VT_LIB` позволяет использовать подтверждённую ранее собранную `ghostty-vt-static.lib` без запуска Zig. Для Web требуется соответствующая WASM-библиотека. Если нужно пересобрать Ghostty из исходников, `CARGO_NET_OFFLINE` сам по себе не ограничивает Zig. Используйте поддерживаемый `GHOSTTY_ZIG_SYSTEM_DIR` с подготовленным набором закреплённых пакетов и прекращайте сборку при недостающей зависимости.

~~~powershell
$env:GHOSTTY_VT_CACHE_DIR = $ghost
$env:ZIG = Join-Path $ghost 'zig-x86_64-windows-0.17.0\zig.exe'
$env:GHOSTTY_SOURCE_DIR = Join-Path $ghost 'seed\ghostty\libghostty-vt-1.4.0-main+83fb956'
~~~

Если эти файлы ещё отсутствуют, загрузите два архива из таблицы через прокси, проверьте SHA-256 командой Get-FileHash и распакуйте в соответственно $ghost и $ghost\seed\ghostty. Zig-папка должна содержать zig.exe, папка Ghostty — build.zig.zon. На этой машине Zig подтвердил версию 0.17.0.

В ходе сборки Zig получил HTTP 400 от внешнего источника через прокси. Применён предусмотренный исходниками обход: получить закреплённые архивы через curl, извлечь корневой каталог каждой зависимости и заполнить кэш командой zig fetch <каталог>. Для Zig 0.17.0 в build.rs также описан дефект zig fetch <tarball>, поэтому используется извлечённый каталог.

Перечень пакетов для подготовки кэша:

| Пакет | Имя архива или URL | Ожидаемый Zig content hash |
| --- | --- | --- |
| uucode | uucode-ea62149739404a73c202b48a33bf6dd2af4bd9b0.tar.gz | uucode-0.2.0-ZZjBPoGFVgCiflJNFc6Io8xzC67B6PA5bUkk4LT0kCxg |
| translate-c | translate_c-02ff0c523fb92a38939b04d0145c4a9602a74d56.tar.gz | translate_c-2.0.0-Q_BUWltOBwBYABF84EUL208pIFeUIwbBs29FmVBaafN5 |
| arocc | https://codeload.github.com/ziglang/arocc/tar.gz/d0c8c4d9c55daa7ef6e40cf0f630a5b5e900989b (зеркало закреплённого коммита Codeberg) | aro-0.0.0-JSD1QtuBNwCASyBtNF3pqTl_W3oAJQGEVyFAtrBSE_Pa |
| highway | highway-66486a10623fa0d72fe91260f96c892e41aceb06.tar.gz | N-V-__8AAGmZhABbsPJLfbqrh6JTHsXhY6qCaLAQyx25e0XE |
| zlib | zlib-1220fed0c74e1019b3ee29edae2051788b080cd96e90d56836eea857b0b966742efb.tar.gz | N-V-__8AAB0eQwD-0MdOEBmz7intriBReIsIDNlukNVoNu6o |
| wuffs | wuffs-7411f488fe2e2c205c3d3b3d28638b7356522930.tar.gz | N-V-__8AAP5JWgCGP_AD0teWpa4krRvE9VPZzvviGdbmN4jI |
| pixels | pixels-12207ff340169c7d40c570b4b6a97db614fe47e0d83b5801a932dcd44917424c8806.tar.gz | N-V-__8AADYiAAB_80AWnH1AxXC0tql9thT-R-DYO1gBqTLc |

Все архивы по имени в таблице находятся на https://deps.files.ghostty.org/. URL и хеши зафиксированы в build.zig.zon, pkg/translate-c/build.zig.zon, pkg/highway/build.zig.zon, pkg/zlib/build.zig.zon и pkg/wuffs/build.zig.zon исходников Ghostty, а для arocc — в build.zig.zon самого translate-c.

Для каждого пакета загрузите архив, просмотрите список файлов, извлеките в отдельную новую папку под $ghost\seed и определите реальный корневой каталог пакета с build.zig.zon либо исходниками C-зависимости. Затем:

~~~powershell
$env:ZIG_GLOBAL_CACHE_DIR = Join-Path $ghost 'zig-pkg-cache'
New-Item -ItemType Directory -Force $env:ZIG_GLOBAL_CACHE_DIR | Out-Null
Push-Location -LiteralPath $env:ZIG_GLOBAL_CACHE_DIR
try {
    # $pkgDir — извлечённый корень одного пакета, $expected — хеш из таблицы
    $actual = (& $env:ZIG fetch $pkgDir | Select-Object -Last 1).Trim()
    if ($LASTEXITCODE -or $actual -ne $expected) {
        throw "Zig content hash mismatch: $actual"
    }
} finally {
    Pop-Location
}
~~~

Повторите для всех семи пакетов. Cargo сам соберёт ghostty-vt-static.lib в процессе нативной сборки. После первичного заполнения кэша сохраняйте этот каталог.

## 5. Сборка Web-интерфейса

Штатная точка входа — [scripts/web.ps1](packages/desktop/scripts/web.ps1). Используется отдельный Cargo target для Web и его вспомогательных модулей. Для контрольной сборки применяется профиль FastRelease: оптимизация, thin LTO, 16 codegen units, разделение WASM на ленивые модули. Опциональный дорогой проход wasm-opt и сжатие Brotli-11 пропускаются. Для сравнения с подписанным релизом нужен единый профиль и полный проход оптимизации.

~~~powershell
Set-Location -LiteralPath $desktop
$env:CARGO_TARGET_DIR = Join-Path $base 'web-target'
$env:CARGO_PROFILE_RELEASE_LTO = 'thin'
$env:CARGO_PROFILE_RELEASE_CODEGEN_UNITS = '16'
$env:CARGO_PROFILE_RELEASE_DEBUG = '0'
$env:OPENCODE_WEB_FAST = '1'
$env:CARGO_NET_OFFLINE = 'true'
$webOut = Join-Path $base 'web'
& .\scripts\web.ps1 -NoServe -FastRelease -Out $webOut
if ($LASTEXITCODE) { throw 'Web build failed' }
~~~

Пример рассчитан на подготовленный кэш. Историческая первичная Web-сборка проводилась с `CARGO_NET_OFFLINE=false` через согласованный прокси.

-NoServe только собирает файлы. Сценарий компилирует opencode-web, собирает Rune CLI, выполняет rune split, wasm-bindgen, финализацию манифеста, гостевые Mermaid/Spell/Terminal Wasm, ресурсы и HTML.

Проверяйте наличие index.html, boot.js, app.js, app_bg.wasm, split-manifest.json и ленивых WASM-частей. Размер основного WASM данного прогона составил 42 353 524 байта, бюджет штатного скрипта 50 МиБ соблюдён. Получено шесть функциональных модулей и один общий модуль. Если компиляция завершилась, но прервался этап упаковки Web, скрипт поддерживает -SkipCargo при наличии всех предварительно собранных вспомогательных бинарников.

Перед нативной упаковкой восстановите исходный Cargo target и уберите специфичные для Web параметры профиля. Это позволяет повторно использовать результаты нативной сборки, полученные с другими параметрами.

~~~powershell
$env:CARGO_TARGET_DIR = Join-Path $base 'cargo-target'
Remove-Item Env:CARGO_PROFILE_RELEASE_LTO, Env:CARGO_PROFILE_RELEASE_CODEGEN_UNITS, Env:CARGO_PROFILE_RELEASE_DEBUG, Env:OPENCODE_WEB_FAST -ErrorAction SilentlyContinue
~~~

## 6. Сборка CLI и сервера V2

Точка входа — [packages/cli/script/build.ts](packages/cli/script/build.ts). CLI содержит сервер V2, TUI и встроенный архив Web. Передайте путь к ранее собранному Web и используйте исходный локальный каталог моделей. Скрипт также включает native PTY и проверенный ripgrep. --skip-install сохраняет выполненное ранее восстановление зависимостей.

~~~powershell
$env:OPENCODE_WEB_DIR = $webOut
$env:OPENCODE_MODELS_SNAPSHOT = Join-Path $repo 'packages\core\src\models-dev\snapshot.txt'
$env:OPENCODE_TARGET = 'windows-x64-baseline'
Set-Location -LiteralPath (Join-Path $repo 'packages\cli')
~~~

### 6.1. Проблема кириллического пути в Bun на Windows

Первая сборка CLI с выходными файлами и кэшем в opencode-2.х\target\migration-baseline завершилась ошибкой:

~~~text
error: failed to copy bun executable into temporary file: ENOENT
error: failed to write compiled executable ...\opencode.exe
~~~

При повторе с ASCII-путями для выхода, временных файлов и кэша Bun 1.4.4 сборка успешно завершилась. Исходники остались в том же репозитории. Точное место сбоя обработки Unicode внутри Bun отдельно не локализовано. Используйте подтверждённую последовательность с отдельным ASCII-каталогом для CLI.

~~~powershell
$ascii = Join-Path (Split-Path -Parent $repo) 'opencode-2.6.4-build-tmp'
if (Test-Path -LiteralPath $ascii) { throw 'Выберите новый временный каталог' }
New-Item -ItemType Directory $ascii | Out-Null
$oldBunCache = $env:BUN_INSTALL_CACHE_DIR
$oldBunInstall = $env:BUN_INSTALL
$oldTemp = $env:TEMP
$oldTmp = $env:TMP

$env:BUN_INSTALL_CACHE_DIR = Join-Path $ascii 'cache'
$env:BUN_INSTALL = Join-Path $ascii 'bun-home'
$env:TEMP = Join-Path $ascii 'tmp'
$env:TMP = $env:TEMP
New-Item -ItemType Directory $env:BUN_INSTALL_CACHE_DIR, $env:TEMP | Out-Null

# При наличии ранее скачанного рантайма используем ту же версию.
$runtime = Join-Path $oldBunCache 'bun-windows-x64-baseline-v1.4.4'
if (Test-Path -LiteralPath $runtime) {
    $copy = Join-Path $env:BUN_INSTALL_CACHE_DIR (Split-Path -Leaf $runtime)
    Copy-Item -LiteralPath $runtime -Destination $copy
    if ((Get-FileHash -LiteralPath $runtime).Hash -ne (Get-FileHash -LiteralPath $copy).Hash) {
        throw 'Bun runtime copy hash mismatch'
    }
}
$cliOut = Join-Path $ascii 'cli'
& $bun run build -- --single --baseline --skip-install ("--outdir=" + $cliOut)
if ($LASTEXITCODE) { throw 'CLI build failed' }
~~~

Отдельный ripgrep можно положить в штатный кэш CLI до компиляции. Источник версии и хеша — [ripgrep/release.ts](packages/core/src/ripgrep/release.ts). Скрипт сам скачивает и проверяет архив при отсутствии кэша. Если сетевой запрос в Bun завершается ошибкой, используйте curl через согласованный прокси:

- Архив https://github.com/BurntSushi/ripgrep/releases/download/16.0.0/ripgrep-16.0.0-x86_64-pc-windows-msvc.zip.
- SHA-256 архива f418ae83e63046a94a7b5f3a44bf3a169f66e689164856ecee02547131c73931.
- Распаковать в packages/cli/.cache/ripgrep/16.0.0-x86_64-pc-windows-msvc, сохранив верхний каталог ripgrep-16.0.0-x86_64-pc-windows-msvc.
- SHA-256 файла rg.exe из проверенного архива — A140AC0EC5346E6AA59E13BDB09F001237632BAFCEDE54C13B885E08EFCECF64.

После завершения CLI перенесите результат в новый выходной каталог внутри проекта. Сравните хеши исходного и целевого EXE и проверьте наследование ACL.

~~~powershell
$source = Join-Path $cliOut 'cli-windows-x64-baseline'
$cliDir = Join-Path $base 'cli-retry\cli-windows-x64-baseline'
if (Test-Path -LiteralPath $cliDir) { throw 'Выберите новый целевой каталог CLI' }
New-Item -ItemType Directory (Join-Path $cliDir 'bin') | Out-Null
foreach ($rel in @('package.json', 'bin\opencode.exe')) {
    $from = Join-Path $source $rel
    $to = Join-Path $cliDir $rel
    Copy-Item -LiteralPath $from -Destination $to
    if ((Get-FileHash -LiteralPath $from).Hash -ne (Get-FileHash -LiteralPath $to).Hash) {
        throw "SHA-256 mismatch: $rel"
    }
    Get-Acl -LiteralPath $to | Select-Object Owner, AreAccessRulesProtected
}
$cli = Join-Path $cliDir 'bin\opencode.exe'
$env:BUN_INSTALL_CACHE_DIR = $oldBunCache
$env:BUN_INSTALL = $oldBunInstall
$env:TEMP = $oldTemp
$env:TMP = $oldTmp
& $cli --version
if ($LASTEXITCODE) { throw 'CLI version check failed' }
~~~

Ожидаемый результат контрольной сборки — opencode v2.6.4. После проверки копии и завершения всех собственных процессов временный ASCII-каталог можно удалить. Перед удалением проверьте его фактический путь, владельца, содержимое и отсутствие перенаправлений.

## 7. Нативное приложение и упаковка

Штатный Windows-сценарий — [apps/installer/scripts/package.ps1](packages/desktop/apps/installer/scripts/package.ps1). Использует [release.ps1](packages/desktop/apps/desktop/scripts/release.ps1), собирает тонкий загрузчик, DLL и комплект ресурсов.

Контрольная сборка использует release-thin и -NoPgo. Включать профиль PGO из исходной версии для этой контрольной сборки не следует: [x86_64-pc-windows-msvc.txt](packages/desktop/apps/desktop/pgo/x86_64-pc-windows-msvc.txt) указывает Rune ec8729ef2605a4ad771a85b986cc357e63b79d62, тогда как текущий Cargo.lock фиксирует другой коммит Rune. Для отдельного оптимизированного релиза подберите соответствующий профиль PGO и повторно проверьте сборку и поведение.

При необходимости предварительно проверить только нативную сборку:

~~~powershell
Set-Location -LiteralPath $desktop
$env:OPENCODE_RUNE_BUNDLE_CLI = '0'
$nativeOut = Join-Path $base 'desktop-stage'
if (Test-Path -LiteralPath $nativeOut) { throw 'Выберите новый каталог для stage' }
& .\apps\installer\scripts\package.ps1 -Out $nativeOut -Arch x64 -Profile release-thin -NoPgo -StageOnly -Tar $tar
if ($LASTEXITCODE) { throw 'Native build failed' }
~~~

Результат располагается в $nativeOut\stage. Для финальной упаковки с локально собранным CLI:

~~~powershell
Set-Location -LiteralPath $desktop
$env:OPENCODE_RUNE_BUNDLE_CLI = '1'
$env:OPENCODE_RUNE_CLI_BIN = $cli
$env:OPENCODE_CLI_VERSION = '2.6.4'
$env:CARGO_TARGET_DIR = Join-Path $base 'cargo-target'
$env:CARGO_NET_OFFLINE = 'true'
$packageOut = Join-Path $base 'package'
if (Test-Path -LiteralPath $packageOut) { throw 'Выберите новый каталог упаковки' }
& .\apps\installer\scripts\package.ps1 -Out $packageOut -Arch x64 -Profile release-thin -NoPgo -Tar $tar
if ($LASTEXITCODE) { throw 'Packaging failed' }
~~~

OPENCODE_RUNE_CLI_BIN исключает загрузку другого опубликованного CLI при упаковке. Его обрабатывает [fetch-cli.mjs](packages/desktop/scripts/fetch-cli.mjs). В комплект попадают opencode-cli.exe и opencode-cli.version с версией 2.6.4.

Пакетный скрипт выпускает три файла:

- OpenCode-Rune-2.6.4-windows-x64.zip
- OpenCode-Rune-2.6.4-windows-x64.tar.zst
- OpenCode-Rune-2.6.4-windows-x64-setup.exe

Setup создаётся Cargo с вложенным архивом TAR.ZST. Сценарий -Payload <архив> позволяет отдельно пересобрать только Setup с уже подготовленным архивом.

**Известное ограничение пакета этого прогона.** Компиляция Setup завершилась успешно с предупреждением Preloading unavailable: missing file digest. Setup can still install its embedded archive. В [payload_catalog.rs](packages/desktop/apps/installer/payload_catalog.rs) используется отдельный системный tar.exe для получения mtree-каталога. При отсутствии digest код формирует пустой каталог предварительной распаковки. Возможность распаковать встроенный архив сохранена в штатном коде. Сам цикл установки в Windows для этой контрольной сборки не проверялся. Перед выпуском пользовательского установщика отдельно проверить предварительную распаковку, основной путь установки, обновление и откат.

## 8. Проверки после сборки

### 8.1. Архивы, SHA-256 и права доступа

~~~powershell
$zip = Join-Path $packageOut 'OpenCode-Rune-2.6.4-windows-x64.zip'
$zst = Join-Path $packageOut 'OpenCode-Rune-2.6.4-windows-x64.tar.zst'
$setup = Join-Path $packageOut 'OpenCode-Rune-2.6.4-windows-x64-setup.exe'
& $tar -tf $zip
if ($LASTEXITCODE) { throw 'ZIP listing failed' }
& $tar -tf $zst
if ($LASTEXITCODE) { throw 'TAR.ZST listing failed' }
Get-FileHash -LiteralPath $zip, $zst, $setup -Algorithm SHA256
~~~

Проверьте отсутствие абсолютных путей, .., символических ссылок и других неожиданных типов архивных записей, используя -tf и -tvf. Извлеките архивы в новые каталоги внутри контрольного окружения.

~~~powershell
$zstDir = Join-Path $base 'verified-payload'
$zipDir = Join-Path $base 'verified-zip'
foreach ($target in @($zstDir, $zipDir)) {
    if (Test-Path -LiteralPath $target) { throw 'Выберите новые каталоги для проверки' }
    New-Item -ItemType Directory $target | Out-Null
}
& $tar -xf $zst -C $zstDir
if ($LASTEXITCODE) { throw 'TAR.ZST extraction failed' }
& $tar -xf $zip -C $zipDir
if ($LASTEXITCODE) { throw 'ZIP extraction failed' }
function Get-PayloadHashes([string]$dir) {
    Get-ChildItem -LiteralPath $dir -File -Recurse -Force |
        ForEach-Object {
            $rel = $_.FullName.Substring($dir.Length + 1)
            "$rel $((Get-FileHash -LiteralPath $_.FullName).Hash)"
        } | Sort-Object
}
$changes = Compare-Object @(Get-PayloadHashes $zstDir) @(Get-PayloadHashes $zipDir)
if ($changes) { $changes; throw 'Архивы содержат разные файлы' }
if ((Get-FileHash -LiteralPath (Join-Path $zstDir 'opencode-cli.exe')).Hash -ne (Get-FileHash -LiteralPath $cli).Hash) {
    throw 'Вложенный CLI отличается от собранного'
}
~~~

Дополнительно сверяются SHA-256 нативного EXE и DLL со сборкой Cargo/stage, содержимое версии CLI и все ресурсы. По [install.rs](packages/desktop/apps/installer/src/install.rs) TAR.ZST включается через include_bytes!. Для проверки самого Setup без запуска сравните хеш полного диапазона встроенного архива с исходным TAR.ZST. В контрольном прогоне использован Python mmap для поиска начала архива в PE и хеширования диапазона длиной ровно с архив.

После получения файлов обязательно проверьте конечного владельца, ACL, наследование, права чтения и запуска для учётной записи пользователя и доступность родительских папок. Команда Get-Acl -LiteralPath <путь> позволяет проверить владельца и списки прав независимо от SHA-256.

### 8.2. Минимальный запуск из изолированной копии

Проверьте версию opencode-cli.exe --version и opencode-desktop.exe --version из проверенного payload. Для функциональной проверки используйте штатный режим OPENCODE_SIMULATE=1 и Drive. Исходники протокола и сценариев находятся в [packages/cli-rs/parity](packages/cli-rs/parity), для Rune — [crates/rune-drive](packages/desktop/crates/rune-drive).

Проверка контрольной сборки выполнялась через вспомогательный target/migration-baseline/baseline-smoke.ts. Этот файл находится в локальном каталоге сборки. Он запускает реальный EXE сервера с serve --hostname 127.0.0.1 --port 0 в отдельном профиле и реальный EXE Rune из распакованного архива с --no-local-server, явным тестовым --server, --directory и уникальным app-id. Команда повторного прогона на текущей машине:

~~~powershell
Set-Location -LiteralPath $repo
& $bun (Join-Path $base 'baseline-smoke.ts') $zstDir
if ($LASTEXITCODE) { throw 'Baseline smoke failed' }
~~~

Сценарий использует фиксированный симулированный ответ, отдельную базу сессий, протокол Drive и localhost. Проверка готовности сервера V2 выполняется по GET /api/info (см. [protocol/groups/server.ts](packages/protocol/src/groups/server.ts)). После появления интерфейса и загрузки модели в тестовом каталоге выдерживается короткая пауза перед вводом, чтобы composer и модель были готовы. Затем проверяются получение HTML, JS, WASM, ввод и отправка сообщения в Rune, отображение ответа и завершённое состояние сессии.

Не подключайте действующий сервер через dev:live или opencode service для этой проверки. Программа Setup при таком сценарии не запускается. Прогоны headless подтверждают связь сервер–CLI–Rune, но не поведение обычного системного окна, GPU, системных уведомлений, установщика и обновления.

## 9. Результат контрольной сборки 20.12.2026

Локальные результаты находятся в target/migration-baseline:

| Файл или каталог | Назначение |
| --- | --- |
| web/ | Готовый Web |
| cli-retry/cli-windows-x64-baseline/bin/opencode.exe | CLI/сервер 2.6.4 |
| desktop-stage-retry2/stage/ | Предварительная сборка нативного EXE и DLL |
| package/ | Полный ZIP, TAR.ZST, Setup |
| verified-payload/, verified-zip/ | Извлечённые копии для сравнения |
| payload-SHA256SUMS.txt | Контрольные суммы 131 файла установленного состава |
| cargo-fetch.log, bun-install.log | Получение зависимостей |
| native-build-retry2.log, web-build-resumed.log, cli-build-retry.log, package-build.log | Журналы успешных этапов |
| smoke-nIkeAl/result.json | Итог изолированного прогона с симуляцией |

Контрольные суммы и размеры артефактов этого прогона:

| Артефакт | Размер, байт | SHA-256 |
| --- | ---: | --- |
| OpenCode-Rune-2.6.4-windows-x64.zip | 244 333 260 | BAD9DEC81466F80D900066435FA5BC0168F6DF8962DE37E9349204139238C5C1 |
| OpenCode-Rune-2.6.4-windows-x64.tar.zst | 233 442 741 | 7887B516C36CB9C4F8529187681BAB72B0C1EBAFA31033213891B63998E3D9D6 |
| OpenCode-Rune-2.6.4-windows-x64-setup.exe | 234 503 680 | 6366FFB361ADEBE6C9255A53BEF80C727F3B992EEAF5088313C364972A989B92 |
| opencode-cli.exe | 297 275 392 | BC387C036E790B369BA3695891F40685F35191C53E62359B3C146FD28E950EA1 |
| opencode-desktop.exe | 372 736 | 29F297A258211003B20D4E272DBB53340F94B1FD2527B56CC633C9A38852447E |
| opencode-desktop.dll | 217 427 968 | 48A138DFB7224E8F47DDE0DD4F4ECD574CB8FA5A2696ED5B437666E3246963D3 |

- Нативный этап Cargo — 30 мин 17 с и дополнительная компиляция тонкого загрузчика 3,73 с. Web-компиляция — 15 мин 48 с, затем разделение, вспомогательные модули и упаковка. Время повторных сборок с заполненными кэшами отличается.
- ZIP и TAR.ZST распакованы независимым bsdtar. SHA-256 всех 131 файла совпали, CLI и нативные бинарники соответствуют сборке.
- Встроенный в Setup TAR.ZST найден по смещению 776 970, длина 233 442 741 байт, хеш совпал с отдельным архивом.
- CLI подтвердил версию 2.6.4. Нативный интерфейс Rune успешно запустился в Drive, сервер отдал встроенный Web (WASM 42 353 524 байта), интерфейс отправил тестовое сообщение и показал ответ, завершённая сессия содержит 3 записи. Симулированный провайдер обработал 2 обращения без ошибок. Оба тестовых процесса завершены.
- Контрольная сборка локальная и неподписанная. Цикл собственно установки, GUI в обычном окне, производительность под рабочей нагрузкой и интеграция с реальными моделями остаются отдельными этапами проверки миграции.
- Для дальнейшей работы сохранить кэши и журналы в target/migration-baseline. Публикация установщика и изменение рабочей установки выполняются после самостоятельной приемки соответствующей версии.

