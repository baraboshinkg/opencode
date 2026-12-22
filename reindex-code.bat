@echo off
rem Operator action: refresh this repository's Codebase-Memory-MCP graph.
setlocal
pushd "%~dp0" || exit /b 1
set "CBM_EXE=%ProgramFiles%\Codebase-Memory-MCP\codebase-memory-mcp.exe"
if not exist "%CBM_EXE%" (
    >&2 echo Missing %CBM_EXE%
    popd
    exit /b 1
)
set "CBM_ALLOWED_ROOT=%CD%"
"%CBM_EXE%" cli --progress index_repository --repo-path "%CD%" --mode full
set "code=%errorlevel%"
popd
if not "%code%"=="0" >&2 echo reindex-code: failed with exit code %code%
exit /b %code%
