export * as PromptToolCatalog from "./prompt-tool-catalog.js"

import { Schema } from "effect"
import { Automation } from "@opencode/schema/automation"
import { effectInputJsonSchema } from "../tool/runtime.js"
import { Input as GlobInput } from "../tool/plugin/glob.js"
import { Input as GrepInput } from "../tool/plugin/grep.js"
import { Input as ReadInput } from "../tool/plugin/read.js"
import { Input as EditInput } from "../tool/plugin/edit.js"
import { Input as WriteInput } from "../tool/plugin/write.js"
import { Input as PatchInput } from "../tool/plugin/patch.js"
import { Input as ShellInput } from "../tool/plugin/shell.js"
import { Input as QuestionInput } from "../tool/plugin/question.js"
import { Input as TodoInput } from "../tool/plugin/todo.js"
import { Input as SkillInput } from "../tool/plugin/skill.js"
import { Input as WebfetchInput } from "../tool/plugin/webfetch.js"
import { Input as WebsearchInput } from "../tool/plugin/websearch.js"
import { Input as CdInput } from "../tool/plugin/cd.js"
import { Input as CancelInput } from "../tool/plugin/cancel.js"
import { Input as ClassifyInput } from "../tool/plugin/classify.js"
import { Input as WaitInput } from "../tool/plugin/wait.js"
import { Input as ImageGenerateInput } from "../tool/plugin/image-generate.js"
import { Input as VideoGenerateInput } from "../tool/plugin/video-generate.js"
import { Input as EnvSecretInput } from "../tool/plugin/env-secret.js"
import { Input as SubagentInput } from "../tool/plugin/subagent.js"
import { Input as SessionInterruptInput } from "../tool/plugin/session-interrupt.js"
import { SearchInput, ReadInput as SessionReadInput } from "../tool/plugin/session-search.js"
import {
  RenameInput,
  MoveInput,
  WorktreeCreateInput,
  WorktreeRemoveInput,
  ModelsInput,
} from "../tool/plugin/opencode.js"
import { CreateToolInput, ReadToolInput, UpdateToolInput, DeleteToolInput } from "../tool/plugin/artifact.js"
import { IDInput, UpdateInput } from "../tool/plugin/automation.js"
import { ListInput as McpResourceListInput, ReadInput as McpResourceReadInput } from "../tool/plugin/mcp-resource.js"
import { ListInput as McpEventsListInput } from "../tool/plugin/mcp-events.js"
import { CreateInput as CrossSessionCreateInput, PromptInput as CrossSessionPromptInput } from "../tool/plugin/cross-session.js"
import {
  FileInput as MachineFileInput,
  ForwardInput as MachineForwardInput,
  UnforwardInput as MachineUnforwardInput,
} from "../tool/plugin/machine.js"
import { FullInput } from "../codemode/tool.js"
import type { Definition } from "./prompt-catalog.js"
import { PromptToolDefaults } from "./prompt-tool-defaults.js"
import { PromptOverrides } from "./prompt-overrides.js"

const schemas: ReadonlyArray<readonly [string, Schema.Top]> = [
  ["glob", GlobInput],
  ["grep", GrepInput],
  ["read", ReadInput],
  ["edit", EditInput],
  ["write", WriteInput],
  ["patch", PatchInput],
  ["shell", ShellInput],
  ["question", QuestionInput],
  ["todowrite", TodoInput],
  ["skill", SkillInput],
  ["webfetch", WebfetchInput],
  ["websearch", WebsearchInput],
  ["cd", CdInput],
  ["cancel", CancelInput],
  ["classify", ClassifyInput],
  ["wait", WaitInput],
  ["generate_image", ImageGenerateInput],
  ["generate_video", VideoGenerateInput],
  ["request_secret", EnvSecretInput],
  ["subagent", SubagentInput],
  ["opencode_session_interrupt", SessionInterruptInput],
  ["opencode_session_search", SearchInput],
  ["opencode_session_read", SessionReadInput],
  ["opencode_session_rename", RenameInput],
  ["opencode_session_move", MoveInput],
  ["opencode_worktree_create", WorktreeCreateInput],
  ["opencode_worktree_remove", WorktreeRemoveInput],
  ["opencode_models", ModelsInput],
  ["opencode_artifact_create", CreateToolInput],
  ["opencode_artifact_read", ReadToolInput],
  ["opencode_artifact_update", UpdateToolInput],
  ["opencode_artifact_delete", DeleteToolInput],
  ["opencode_list_mcp_resources", McpResourceListInput],
  ["opencode_read_mcp_resource", McpResourceReadInput],
  ["opencode_list_mcp_events", McpEventsListInput],
  ["opencode_session_create", CrossSessionCreateInput],
  ["opencode_session_prompt", CrossSessionPromptInput],
  ["machine_copy", MachineFileInput],
  ["machine_move", MachineFileInput],
  ["machine_forward", MachineForwardInput],
  ["machine_unforward", MachineUnforwardInput],
  ["automation_create", Automation.Request],
  ["automation_update", UpdateInput],
  ["automation_pause", IDInput],
  ["automation_resume", IDInput],
  ["automation_delete", IDInput],
  ["execute", FullInput],
]

export const definitions: ReadonlyArray<Definition> = (() => {
  const seen = new Set<string>()
  const result: Definition[] = []
  for (const [tool, schema] of schemas) {
    const json = effectInputJsonSchema(schema)
    for (const item of PromptOverrides.collectSchemaDescriptions(json)) {
      const path = PromptOverrides.toolInputPath(tool, item.path)
      const id = `tool.${tool}.input.${path}`
      if (seen.has(id)) continue
      seen.add(id)
      result.push({
        id,
        group: "tools",
        owner: `packages/core/src/tool/plugin input schema (${tool}) / packages/schema/src`,
        substitution: `Provider tool inputSchema description at ${tool}.input.${path} and Code Mode catalog/search signature JSDoc for tool.${tool}`,
        requestKinds: ["primary", "subagent", "compaction", "generate"],
        defaultText: item.text,
        overrideSupported: true,
      })
    }
  }
  for (const [name, defaultText] of Object.entries(PromptToolDefaults.descriptions)) {
    const id = `tool.${name}.description`
    result.push({
      id,
      group: "tools",
      owner: `packages/core/src/tool/plugin (${name}) / TASK-07 inventory`,
      substitution: `Provider tool description and Code Mode catalog listing for ${name}`,
      requestKinds: ["primary", "subagent", "compaction", "generate"],
      defaultText,
      overrideSupported: true,
    })
  }
  for (const [id, defaultText] of Object.entries(PromptToolDefaults.namespaces)) {
    result.push({
      id,
      group: "tools",
      owner: "packages/core/src/tool/plugin namespace registration / TASK-07 inventory",
      substitution: "Code Mode catalog namespace description",
      requestKinds: ["primary", "subagent"],
      defaultText,
      overrideSupported: true,
    })
  }
  return result
})()
