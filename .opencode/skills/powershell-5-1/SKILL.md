---
name: powershell-5-1
description: Avoid known PowerShell 5.1 syntax, quoting, and encoding traps in this project environment
---

# PowerShell 5.1 constraints

Use these rules only when the active role's authorized shell is actually Windows PowerShell 5.1. Use the actual project command and save scratch files and evidence in the task directory.

- PowerShell 5.1 has no ternary `? :` operator; use `if/else`.
- Do not embed multi-line or heavily quoted JavaScript in `node -e "..."`; quoting is fragile. Write a temporary `.cjs` file under a scratch directory in the task and run it instead.
- `>` redirection may produce UTF-16/BOM output and can corrupt JSON expected as UTF-8. `Out-File -Encoding utf8` in 5.1 emits a BOM. For BOM-free JSON use `[IO.File]::WriteAllText($path, $value, [Text.UTF8Encoding]::new($false))` with a path in the task directory.
- `-ErrorAction` cannot be appended to a method call in a pipeline (for example `$r.Content.Substring(...) -ErrorAction ...`); use `try/catch` around the operation.
- Keep temporary scripts in the task scratch directory and cited outputs in the task evidence directory. Delete only individually named scratch files you created when explicitly permitted.
