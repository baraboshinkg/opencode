<#
Indexes the documentation this project declares in .opencode/docs-libraries.json into the machine's Grounded Docs
store. Run explicitly from the project root:
    pwsh -NoProfile -File .opencode/mcp/docs-sync.ps1 [-DryRun] [-Force] [<library name>...]
-Force re-indexes even a completed index (reindex-docs.bat in the project root); names limit the run to those
manifest entries.

A library is scraped when the store has no completed index for its name and version, or with -Force. The version is the entry's
"version", else the version installed in node_modules/<package>, else the package.json range without ^ or ~, else
none. The store is shared by every project on the machine, so one sync runs at a time (<Grounded Docs>\run\
sync.lock); a second start without -Force fails with a busy message, and an index left "running" by a killed sync is scraped again by the next
one. Libraries that a manifest lists are indexed through this script, not through manage-index.ps1, so that the lock
covers them.

Entry: { "name", "url", "package"?, "version"?, "options"?: { "scope", "includePatterns", "excludePatterns",
"maxPages", "maxDepth", "maxConcurrency", "scrapeMode" } }. Keys starting with "$" are comments. Logs:
<Grounded Docs>\logs\sync-<project folder>.log (one summary line per run) and index-<library>.log per scrape.
Uses the installation's public command manage-index.ps1 under the absolute GROUNDED_DOCS_HOME.
#>
[CmdletBinding(PositionalBinding = $false)]
param(
    [string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
    # Print what would be scraped and stop; nothing is locked or written.
    [switch]$DryRun,
    # Re-index even a completed index and wait briefly for another project to release the store.
    [switch]$Force,
    [ValidateRange(1, 86400)][int]$ScrapeTimeoutSeconds = 900,
    # Only these manifest entries (names); all when empty. Not "$Library": PowerShell names are case-insensitive,
    # so it would be the loop variable $library below.
    [Parameter(ValueFromRemainingArguments = $true)][string[]]$Names
)

$ErrorActionPreference = "Stop"

$ProjectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path
$manifestPath = Join-Path $ProjectRoot ".opencode\docs-libraries.json"
if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
    throw "Project documentation manifest is missing: $manifestPath"
}
$manifest = Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json
if ($manifest.libraries -isnot [array]) { throw "The project manifest must have a libraries array." }
$libraries = @($manifest.libraries)
foreach ($library in $libraries) {
    $source = $null
    if ($library.name -notmatch '^[A-Za-z0-9][A-Za-z0-9_.-]*$' -or
        -not [uri]::TryCreate([string]$library.url, [UriKind]::Absolute, [ref]$source) -or
        $source.Scheme -notin @("http", "https") -or $source.UserInfo) {
        throw "Each library needs a safe name and an absolute HTTP(S) URL without credentials."
    }
    if ($library.package -and $library.package -notmatch '^(?:@[a-zA-Z0-9_.-]+/)?[a-zA-Z0-9][a-zA-Z0-9_.-]*$') {
        throw "Invalid npm package for library $($library.name)."
    }
}
if ($Names) {
    $unknown = @($Names | Where-Object { $_ -notin $libraries.name })
    if ($unknown) { throw "not in .opencode/docs-libraries.json: $($unknown -join ', ')" }
    $libraries = @($libraries | Where-Object { $_.name -in $Names })
}
if ($libraries.Count -eq 0) {
    Write-Output "No documentation libraries declared for this project."
    exit 0
}

$gdHome = $env:GROUNDED_DOCS_HOME
if (-not $gdHome -or -not [IO.Path]::IsPathFullyQualified($gdHome)) {
    throw "Set GROUNDED_DOCS_HOME to the absolute path of the installed Grounded Docs."
}
$manageIndex = Join-Path $gdHome "scripts\manage-index.ps1"
if (-not (Test-Path -LiteralPath $manageIndex)) {
    [Console]::Error.WriteLine("Grounded Docs is not installed at $gdHome (set GROUNDED_DOCS_HOME)")
    exit 1
}
$pwsh = (Get-Process -Id $PID).Path

$logDir = Join-Path $gdHome "logs"
if (-not $DryRun) { New-Item -ItemType Directory -Force -Path $logDir | Out-Null }
$syncLog = Join-Path $logDir ("sync-" + (Split-Path -Leaf $ProjectRoot) + ".log")
function Write-SyncLog([string]$Message) {
    $line = (Get-Date -Format "yyyy-MM-dd HH:mm:ss") + " " + $Message
    Add-Content -LiteralPath $syncLog -Encoding utf8 -Value $line
    Write-Host $line   # visible when run by hand; the background run has no console
}

$lock = $null
if (-not $DryRun) {
    $lockPath = Join-Path $gdHome "run\sync.lock"
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $lockPath) | Out-Null
    $waiting = $false
    $deadline = (Get-Date).AddSeconds(60)
    while (-not $lock) {
        try {
            $lock = [System.IO.File]::Open($lockPath, [System.IO.FileMode]::OpenOrCreate, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
        }
        catch {
            if (-not $Force -or (Get-Date) -ge $deadline) { throw "Grounded Docs index lock is unavailable: $($_.Exception.Message)" }
            if (-not $waiting) { Write-Host "Another documentation sync is running; waiting for it to finish..."; $waiting = $true }
            Start-Sleep -Seconds 5
        }
    }
}

function Resolve-LibraryVersion($Library) {
    if ($Library.version) { return [string]$Library.version }
    if (-not $Library.package) { return "" }
    $installed = Join-Path $ProjectRoot ("node_modules\" + ($Library.package -replace "/", "\") + "\package.json")
    if (Test-Path -LiteralPath $installed) {
        return [string](Get-Content -Raw -LiteralPath $installed | ConvertFrom-Json).version
    }
    $packageJson = Join-Path $ProjectRoot "package.json"
    if (Test-Path -LiteralPath $packageJson) {
        $package = Get-Content -Raw -LiteralPath $packageJson | ConvertFrom-Json
        foreach ($section in "dependencies", "devDependencies") {
            $deps = $package.$section
            if ($deps -and $deps.PSObject.Properties[$Library.package]) {
                $range = ([string]$deps.PSObject.Properties[$Library.package].Value) -replace "^[\^~=v]+", ""
                if ($range -match "^\d+(\.\d+){0,2}$") { return $range }
            }
        }
    }
    return ""
}

function Get-ScrapeArguments($Library, [string]$Version) {
    $arguments = @("scrape", $Library.name, $Library.url, "--logo", "false")
    if ($Version) { $arguments += @("--version", $Version) }
    $options = $Library.options
    if ($options) {
        if ($options.scope) { $arguments += @("--scope", [string]$options.scope) }
        foreach ($pattern in @($options.includePatterns)) { if ($pattern) { $arguments += @("--include-pattern", [string]$pattern) } }
        foreach ($pattern in @($options.excludePatterns)) { if ($pattern) { $arguments += @("--exclude-pattern", [string]$pattern) } }
        if ($options.maxPages) { $arguments += @("--max-pages", [string]$options.maxPages) }
        if ($options.maxDepth) { $arguments += @("--max-depth", [string]$options.maxDepth) }
        if ($options.maxConcurrency) { $arguments += @("--max-concurrency", [string]$options.maxConcurrency) }
        if ($options.scrapeMode) { $arguments += @("--scrape-mode", [string]$options.scrapeMode) }
    }
    return $arguments
}

function Invoke-DocsIndex([string[]]$Arguments, [int]$TimeoutSeconds) {
    $process = [Diagnostics.Process]::new()
    $process.StartInfo.FileName = $pwsh
    $process.StartInfo.UseShellExecute = $false
    $process.StartInfo.CreateNoWindow = $true
    $process.StartInfo.RedirectStandardOutput = $true
    $process.StartInfo.RedirectStandardError = $true
    foreach ($argument in (@("-NoProfile", "-File", $manageIndex) + $Arguments)) {
        $process.StartInfo.ArgumentList.Add($argument)
    }
    $started = $false
    try {
        $started = $process.Start()
        if (-not $started) { throw "Не удалось запустить manage-index." }
        $stdout = $process.StandardOutput.ReadToEndAsync()
        $stderr = $process.StandardError.ReadToEndAsync()
        if (-not $process.WaitForExit($TimeoutSeconds * 1000)) {
            if (-not $process.HasExited) { $process.Kill($true) }
            if (-not $process.WaitForExit(5000)) { throw "manage-index не завершился после остановки." }
            throw "manage-index превысил предел ожидания $TimeoutSeconds секунд."
        }
        if (-not ($stdout.Wait(5000) -and $stderr.Wait(5000))) {
            throw "manage-index завершился, но его дочерние потоки вывода остались открыты."
        }
        return @{ Code = $process.ExitCode; Output = $stdout.Result; ErrorText = $stderr.Result }
    }
    finally {
        try {
            if ($started -and -not $process.HasExited) {
                try { $process.Kill($true) }
                catch { if (-not $process.HasExited) { throw } }
                if (-not $process.WaitForExit(5000)) { throw "manage-index остался запущен после прерывания." }
            }
        }
        finally { $process.Dispose() }
    }
}

function Get-SyncHash([string]$Text) {
    return [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($Text)))
}

try {
    $listed = Invoke-DocsIndex -Arguments @("list", "--output", "json", "--logo", "false") -TimeoutSeconds 30
    if ($listed.Code -ne 0) { throw "manage-index list завершился с кодом $($listed.Code). $($listed.ErrorText)" }
    $indexed = @($listed.Output | ConvertFrom-Json)

    $scraped = 0
    $failed = 0
    foreach ($library in $libraries) {
        $version = Resolve-LibraryVersion $library
        $entry = $indexed | Where-Object { $_.name -eq $library.name } | Select-Object -First 1
        $done = $entry -and @($entry.versions | Where-Object { [string]$_.version -eq $version -and $_.status -eq "completed" }).Count -gt 0
        $label = if ($version) { "$($library.name) $version" } else { $library.name }
        $arguments = Get-ScrapeArguments $library $version
        $parameters = Get-SyncHash (ConvertTo-Json -InputObject @($arguments) -Compress)
        $indexKey = Get-SyncHash (ConvertTo-Json -InputObject @($library.name.ToLowerInvariant(), $version) -Compress)
        $stamp = Join-Path $gdHome ("run\opencode-docs-" + $indexKey + ".sha256")
        if ($done -and -not $Force -and (Test-Path -LiteralPath $stamp -PathType Leaf) -and
            (Get-Content -Raw -LiteralPath $stamp).Trim() -eq $parameters) { continue }
        if ($DryRun) {
            Write-Output ("would scrape {0}: {1}" -f $label, ($arguments -join " "))
            continue
        }
        $libraryLog = Join-Path $logDir ("index-" + $library.name + ".log")
        Write-SyncLog "scrape $label from $($library.url) (project $ProjectRoot)"
        $started = Get-Date
        if (Test-Path -LiteralPath $stamp -PathType Leaf) {
            Remove-Item -LiteralPath $stamp -ErrorAction Stop
        }
        try {
            $result = Invoke-DocsIndex -Arguments $arguments -TimeoutSeconds $ScrapeTimeoutSeconds
            Set-Content -LiteralPath $libraryLog -Encoding utf8 -Value ($result.Output + [Environment]::NewLine + $result.ErrorText)
            $code = $result.Code
            if ($code -eq 0) { Set-Content -LiteralPath $stamp -Encoding ascii -Value $parameters }
        }
        catch {
            Set-Content -LiteralPath $libraryLog -Encoding utf8 -Value $_.Exception.Message
            $code = 1
        }
        $scraped += 1
        if ($code -ne 0) { $failed += 1 }
        $pages = Select-String -LiteralPath $libraryLog -Pattern "Successfully scraped \d+ pages" | Select-Object -Last 1
        Write-SyncLog ("{0}: exit {1} in {2:N0} s; {3}" -f $label, $code, ((Get-Date) - $started).TotalSeconds, $(if ($pages) { $pages.Matches[0].Value } else { "see $libraryLog" }))
    }
    if (-not $DryRun) { Write-SyncLog "checked $($libraries.Count) libraries of $ProjectRoot, scraped $scraped, failed $failed" }
    if ($failed) { exit 1 }
}
catch {
    if ($DryRun) { [Console]::Error.WriteLine($_.Exception.Message) }
    else { Write-SyncLog "sync failed: $($_.Exception.Message)" }
    exit 1
}
finally {
    if ($lock) { $lock.Dispose() }
}
