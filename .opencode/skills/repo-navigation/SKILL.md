---
name: repo-navigation
description: Search, read and context-budget tactics for non-trivial investigations in this repository
---

# Repository navigation

Load this when an investigation spans several modules or files, or when a file is
large enough that reading it naively would dominate the context. Skip it for a
localized lookup where the next action is already obvious.

## Search order

Use `grep` when you know a symbol or string. Prefer exact searches before broad
ones.

Use `glob` when you need to locate files.

Then `read` the smallest complete unit that preserves the relevant context.

## Reading

Pass `offset` and `limit` for large source or text files.

Start with 160–240 lines for a localized investigation. Increase it when the
relevant function, type, module or surrounding invariants would otherwise be
split across reads.

Reading a complete small or medium file is fine when the whole file is relevant
and doing so avoids repeated fragmented reads.

For files over 1000 lines:

- for a localized investigation, search for the relevant symbol or text first;
- when full coverage is required, read successive bounded ranges through the end;
- read complete relevant ranges, normally ≤ 300 lines per range;
- do not re-read a range unless the file changed or verification requires it.

## Context budget

Automatic compaction is configured in `opencode.jsonc`; you do not manage the
window manually. What you do control is what you pull into it:

- set `read.offset` / `read.limit` for large files;
- filter or tail long command output;
- do not load unrelated files or full logs.

After compaction, first restore the complete applicable instruction chain and the current role, task.md and actual reports. For ordinary source files, locate the required symbol and read the complete relevant block. Use Codebase-Memory-MCP when enabled and listed for your role. Confirm graph findings against current source.
