---
name: codebase-memory
description: Use the local Codebase-Memory-MCP graph for cross-file symbol discovery, callers and callees, architecture, dependency paths and change impact.
---

# Codebase-Memory-MCP

Use the graph for cross-file relationships, symbol discovery, callers, callees, and change impact. Use grep and read for localized lookups. For broad investigations, also load repo-navigation.

## Select the project and check freshness

1. Call `codebase_memory_list_projects` and select the entry whose root_path matches the current repository root. Use its returned project identifier in subsequent graph queries.
2. Call `codebase_memory_index_status` with that identifier. Check status, root_path, watch state, parse coverage, and any reported missing or unresolved data. If the project is absent or the index is unavailable, use grep/read and record the coverage gap in your report.
3. The native MCP watches the repository during active sessions. Updates can take time. After edits, use the actual source for current definitions and use the graph only when appropriate.

The operator can refresh the graph through reindex-code.bat. Agents use the inspection tools; repository indexing and removal of indexes are operator actions.

## Tools

- `codebase_memory_search_graph`: find a symbol by name, qualified name, type, or file.
- `codebase_memory_trace_path`: inspect callers and callees. Specify the direction, depth, and a narrow result limit.
- `codebase_memory_get_code_snippet` and `codebase_memory_get_file_outline`: inspect the location and surrounding structure.
- `codebase_memory_search_code`: search within indexed files.
- `codebase_memory_get_graph_schema`, `codebase_memory_get_architecture`, `codebase_memory_query_graph`, `codebase_memory_compare_graphs`, `codebase_memory_check_index_coverage`, and `codebase_memory_detect_changes`: use when the task needs the corresponding structural evidence.

## Evidence

Confirm relevant graph findings against the current source, particularly after edits or when the index reports partial parsing or unresolved calls. Do not treat an omitted edge as proof of absence. Prefer small, precise queries and read only the source needed for the task.
