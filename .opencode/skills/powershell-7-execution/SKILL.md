---
name: powershell-7-execution
description: Load before writing a shell command with pipes, output filtering, quoting, encoding, environment variables, file operations or process control. The shell tool runs PowerShell 7, not bash.
---

# PowerShell 7

Load this only for an authorized shell call by the active role, after establishing that the current shell is PowerShell 7. The OpenCode tool is named `bash` even on Windows. Do not wrap commands in another `pwsh -Command`. Use the verified commands and working directory of the current task; test scripts and evidence belong to its task directory. For a project command that requires Windows PowerShell 5.1, use the installed compatible shell and its skill.

## Bash utilities that do not exist

| Bash | PowerShell 7 |
|---|---|
| `cmd \| tail -N` | `cmd \| Select-Object -Last N` |
| `cmd \| head -N` | `cmd \| Select-Object -First N` |
| `tail -N file` | `Get-Content file -Tail N` |
| `grep pattern file` | `Select-String -Pattern 'pattern' -Path file` |
| `cmd \| grep x` | `cmd \| Select-String 'x'` |
| `wc -l file` | `(Get-Content file \| Measure-Object -Line).Lines` |
| `sed`, `awk` | do not use; edit files with the `edit` tool |
| `test -f file` | `Test-Path file` |
| `VAR=x cmd` | `$env:VAR = 'x'; cmd` |
| `$(cmd)` / backticks | `$(cmd)` works; backtick is the PowerShell escape character |

For searching and reading files prefer the `grep`, `glob` and `read` tools over
shell commands.

## Rules

- Set the tool's working directory to the project root or the explicitly authorized project subdirectory.
- Run `npm` scripts without pipes: `npm test`, not `npm test 2>&1 | tail`.
  The tool truncates long output by itself.
- `&&` and `||` work. `2>&1` works.
- Single quotes are literal; double quotes expand `$variables`. Prefer single
  quotes unless expansion is needed.
- Do not put multi-line or heavily quoted JavaScript into `node -e "..."`.
  Write a temporary script in a scratch directory in the current task and run it from the authorized working directory. Retain cited evidence in the task directory. Delete only named, owned scratch files when explicitly permitted.
- Shell state (variables, current directory) is not persistent between tool
  calls.

## Encoding

Each call may start a fresh PowerShell process. If its console output garbles non-ASCII text, set UTF-8 before repeating the same authorized read:

```powershell
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new(); <command>
```

Garbled text is never evidence: draw no conclusion from it. Read the file with
the read tool, or rerun the command with the line above.
