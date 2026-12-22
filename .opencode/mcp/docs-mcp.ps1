# Start an already installed Grounded Docs MCP after explicit project opt-in.
# Index updates are a separate operator action. Keep stdout for MCP messages.
$ErrorActionPreference = "Stop"

$gdHome = $env:GROUNDED_DOCS_HOME
if (-not $gdHome -or -not [IO.Path]::IsPathFullyQualified($gdHome)) {
    [Console]::Error.WriteLine("Grounded Docs: [зависимость] GROUNDED_DOCS_HOME не задан или не является абсолютным путём к установленному Grounded Docs.")
    exit 1
}
$server = Join-Path $gdHome "scripts\mcp.ps1"
if (-not (Test-Path -LiteralPath $server)) {
    [Console]::Error.WriteLine("Grounded Docs: [зависимость] отсутствует сценарий запуска $server. Проверьте GROUNDED_DOCS_HOME.")
    exit 1
}

& $server
$serverExit = $LASTEXITCODE
if ($serverExit) {
    [Console]::Error.WriteLine("Grounded Docs: [завершение] $server вернул код $serverExit. Проверьте исходную ошибку процесса.")
}
exit $serverExit
