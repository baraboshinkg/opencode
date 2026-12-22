@echo off
rem Operator action: build the declared Grounded Docs indexes; requires pwsh and GROUNDED_DOCS_HOME.
setlocal
pushd "%~dp0" || exit /b 1
if not exist ".opencode\mcp\docs-sync.ps1" (
    >&2 echo Missing .opencode\mcp\docs-sync.ps1
    popd
    exit /b 1
)
pwsh -NoProfile -File ".opencode\mcp\docs-sync.ps1" -Force %*
set "code=%errorlevel%"
popd
if not "%code%"=="0" >&2 echo reindex-docs: failed with exit code %code%
exit /b %code%
