export * as SessionPromptCatalog from "./prompt-catalog.js"

import { PromptCatalog } from "@opencode/schema/prompt-catalog"
import { PromptDefaults } from "./prompt-defaults.js"
import { PromptToolCatalog } from "./prompt-tool-catalog.js"

export interface Definition {
  readonly id: string
  readonly group: PromptCatalog.Entry["group"]
  readonly owner: string
  readonly substitution: string
  readonly requestKinds: readonly string[]
  readonly defaultText: string
  readonly overrideSupported: boolean
  readonly incompatibility?: string
}

const SYSTEM_KINDS = ["primary", "subagent", "compaction", "generate"] as const

const baseDefinitions: ReadonlyArray<Definition> = [
  {
    id: "session.system.base",
    group: "system",
    owner: "packages/core/src/session/system-prompt.ts (SessionSystemPrompt.make) + session/runner/prompt/system.txt",
    substitution:
      "SessionSystemPrompt.make -> SessionModelRequest.baseTranscript system[0]; `${OPENCODE_TOOL_GUIDANCE}` is replaced by session.system.tool-guidance. Explicit agent.system bypasses this template.",
    requestKinds: SYSTEM_KINDS,
    defaultText: PromptDefaults.SYSTEM_BASE_PROMPT,
    overrideSupported: true,
  },
  {
    id: "session.system.tool-guidance",
    group: "system",
    owner: "packages/core/src/session/system-prompt.ts (SessionSystemPrompt.render)",
    substitution:
      "Replaces `${OPENCODE_TOOL_GUIDANCE}` in the rendered base/model template; the built-in default subset depends on the active tools snapshot (shell/write/edit/question).",
    requestKinds: SYSTEM_KINDS,
    defaultText: PromptDefaults.SYSTEM_TOOL_GUIDANCE_DEFAULT,
    overrideSupported: true,
  },
  {
    id: "session.system.parallel-tools",
    group: "system",
    owner: "packages/core/src/session/system-prompt.ts (PARALLEL_TOOLS_LINE)",
    substitution:
      "Line in base and model override templates; Code Mode replaces it with session.system.codemode-parallel in SessionModelRequest.replaceCodeModeParallel.",
    requestKinds: SYSTEM_KINDS,
    defaultText: PromptDefaults.SYSTEM_PARALLEL_TOOLS_LINE,
    overrideSupported: true,
  },
  {
    id: "session.system.codemode-parallel",
    group: "system",
    owner: "packages/core/src/session/system-prompt.ts (CODEMODE_PARALLEL_LINE)",
    substitution: "Replaces session.system.parallel-tools in system[0] when full Code Mode offers `execute`.",
    requestKinds: SYSTEM_KINDS,
    defaultText: PromptDefaults.SYSTEM_CODEMODE_PARALLEL_LINE,
    overrideSupported: true,
  },
  {
    id: "session.system.model.gpt",
    group: "system",
    owner: "packages/core/src/plugin/system-prompt/gpt.txt (optimize.ts OpenAIPlugin)",
    substitution: "Override of system[0] for GPT models without gpt-6.2/astra; context/compaction/generate hooks, only when agent.system is empty.",
    requestKinds: SYSTEM_KINDS,
    defaultText: PromptDefaults.MODEL_PROMPT_GPT,
    overrideSupported: true,
  },
  {
    id: "session.system.model.gpt_6_2",
    group: "system",
    owner: "packages/core/src/plugin/system-prompt/gpt-6.2.txt (optimize.ts OpenAIPlugin)",
    substitution: "Override of system[0] for gpt-6.2/gpt-6-2/gpt-62/gpt-latest/gpt-sol-latest/gpt-terra-latest model IDs.",
    requestKinds: SYSTEM_KINDS,
    defaultText: PromptDefaults.MODEL_PROMPT_GPT_6_2,
    overrideSupported: true,
  },
  {
    id: "session.system.model.gpt_astra",
    group: "system",
    owner: "packages/core/src/plugin/system-prompt/gpt-astra.txt (optimize.ts OpenAIPlugin)",
    substitution: "Override of system[0] for gpt-*-astra models before major 6.3.",
    requestKinds: SYSTEM_KINDS,
    defaultText: PromptDefaults.MODEL_PROMPT_GPT_ASTRA,
    overrideSupported: true,
  },
  {
    id: "session.system.model.gpt_astra_6_3",
    group: "system",
    owner: "packages/core/src/plugin/system-prompt/gpt-astra-6.3.txt (optimize.ts OpenAIPlugin)",
    substitution: "Override of system[0] for gpt-astra-latest and gpt-astra 6.3+ model IDs.",
    requestKinds: SYSTEM_KINDS,
    defaultText: PromptDefaults.MODEL_PROMPT_GPT_ASTRA_6_3,
    overrideSupported: true,
  },
  {
    id: "session.system.model.trinity",
    group: "system",
    owner: "packages/core/src/plugin/system-prompt/trinity.txt (optimize.ts ArceePlugin)",
    substitution: "Override of system[0] for model IDs containing trinity; `${OPENCODE_TOOL_GUIDANCE}` is substituted on render.",
    requestKinds: SYSTEM_KINDS,
    defaultText: PromptDefaults.MODEL_PROMPT_TRINITY,
    overrideSupported: true,
  },
  {
    id: "session.system.model.anthropic",
    group: "system",
    owner: "packages/core/src/plugin/system-prompt/anthropic.txt (optimize.ts AnthropicPlugin)",
    substitution: "Appended to system[0] after a blank line for model IDs containing claude.",
    requestKinds: SYSTEM_KINDS,
    defaultText: PromptDefaults.MODEL_PROMPT_ANTHROPIC,
    overrideSupported: true,
  },
  {
    id: "session.system.model.meta",
    group: "system",
    owner: "packages/core/src/plugin/system-prompt/meta.txt (optimize.ts MetaPlugin)",
    substitution: "Appended to system[0] for model IDs containing muse.",
    requestKinds: SYSTEM_KINDS,
    defaultText: PromptDefaults.MODEL_PROMPT_META,
    overrideSupported: true,
  },
  {
    id: "session.system.model.meta_ember",
    group: "system",
    owner: "packages/core/src/plugin/system-prompt/meta-ember.txt (optimize.ts MetaPlugin after-first-line)",
    substitution: "Inserted after the opening line of system[0] for model IDs containing muse-ember.",
    requestKinds: SYSTEM_KINDS,
    defaultText: PromptDefaults.MODEL_PROMPT_META_EMBER,
    overrideSupported: true,
  },
  {
    id: "session.system.model.kimi",
    group: "system",
    owner: "packages/core/src/plugin/system-prompt/kimi.txt (optimize.ts KimiPlugin)",
    substitution: "Appended to system[0] by kimi model family or id/name substring for custom providers.",
    requestKinds: SYSTEM_KINDS,
    defaultText: PromptDefaults.MODEL_PROMPT_KIMI,
    overrideSupported: true,
  },
  {
    id: "session.system.model_identity",
    group: "system",
    owner: "packages/core/src/plugin/identity.ts (identity)",
    substitution:
      "SystemPart inserted at index 1 by context/compaction/generate hooks; placeholders `${name}`, `${providerID}`, `${id}`. Not present in title requests.",
    requestKinds: SYSTEM_KINDS,
    defaultText: PromptDefaults.MODEL_IDENTITY_TEMPLATE,
    overrideSupported: true,
  },
  {
    id: "agent.explore.system",
    group: "agent",
    owner: "packages/core/src/plugin/agent.ts (PROMPT_EXPLORE)",
    substitution:
      "Agent.Info.system for explore -> baseTranscript system[0]; the saved override applies when agent.system equals the built-in default; explicit configured agent.system wins.",
    requestKinds: ["subagent"],
    defaultText: PromptDefaults.PROMPT_EXPLORE,
    overrideSupported: true,
  },
  {
    id: "agent.title.system",
    group: "agent",
    owner: "packages/core/src/plugin/agent.ts (PROMPT_TITLE)",
    substitution:
      "SessionTitle.attempt system from agent.system; saved override applies when agent.system equals the built-in default; explicit configured agent.system wins.",
    requestKinds: ["title"],
    defaultText: PromptDefaults.PROMPT_TITLE,
    overrideSupported: true,
  },
  {
    id: "agent.summary.system",
    group: "agent",
    owner: "packages/core/src/plugin/agent.ts (PROMPT_SUMMARY)",
    substitution:
      "Registered hidden summary role system; not selected by current primary/title/generate/compaction request kinds. Override is wired if the role is selected.",
    requestKinds: ["summary"],
    defaultText: PromptDefaults.PROMPT_SUMMARY,
    overrideSupported: true,
  },
  {
    id: "agent.build.description",
    group: "agent",
    owner: "packages/core/src/plugin/agent.ts (build description)",
    substitution: "Agent.Info.description -> /api/agent and subagent metadata; saved override applies when the configured description equals the built-in default.",
    requestKinds: ["agent"],
    defaultText: PromptDefaults.AGENT_BUILD_DESCRIPTION,
    overrideSupported: true,
  },
  {
    id: "agent.general.description",
    group: "agent",
    owner: "packages/core/src/plugin/agent.ts (general description)",
    substitution: "Agent.Info.description -> /api/agent and subagent lists; explicit configured description wins.",
    requestKinds: ["agent"],
    defaultText: PromptDefaults.AGENT_GENERAL_DESCRIPTION,
    overrideSupported: true,
  },
  {
    id: "agent.explore.description",
    group: "agent",
    owner: "packages/core/src/plugin/agent.ts (explore description)",
    substitution:
      "Agent.Info.description -> /api/agent and tool.subagent available agents list; explicit configured description wins.",
    requestKinds: ["agent", "subagent"],
    defaultText: PromptDefaults.AGENT_EXPLORE_DESCRIPTION,
    overrideSupported: true,
  },
  {
    id: "agent.plan.description",
    group: "agent",
    owner: "packages/core/src/plugin/plan.ts (plan description)",
    substitution: "Agent.Info.description -> /api/agent and subagent lists; explicit configured description wins.",
    requestKinds: ["agent"],
    defaultText: PromptDefaults.AGENT_PLAN_DESCRIPTION,
    overrideSupported: true,
  },
  {
    id: "agent.plan.selected",
    group: "agent",
    owner: "packages/core/src/plugin/plan.ts (selected(directory))",
    substitution:
      "Agent.Info.instructions.selected -> core/agent instruction while Plan is active; placeholder `${directory}` resolves to the global .opencode/plan directory.",
    requestKinds: ["primary", "subagent"],
    defaultText: PromptDefaults.PLAN_SELECTED_TEMPLATE,
    overrideSupported: true,
  },
  {
    id: "agent.plan.unselected",
    group: "agent",
    owner: "packages/core/src/plugin/plan.ts (unselected)",
    substitution: "Agent.Info.instructions.unselected -> core/agent instruction when switching away from Plan.",
    requestKinds: ["primary", "subagent"],
    defaultText: PromptDefaults.PLAN_UNSELECTED,
    overrideSupported: true,
  },
  {
    id: "session.title.message",
    group: "title",
    owner: "packages/core/src/session/title.ts (messagePrompt)",
    substitution:
      "User message framing of the first title request. Override placeholders: `${text}`, `${currentTitle}`, `${truncatedCurrentTitle}`, `${titleInstruction}`.",
    requestKinds: ["title"],
    defaultText: PromptDefaults.TITLE_MESSAGE_TEMPLATE,
    overrideSupported: true,
  },
  {
    id: "session.title.conversation",
    group: "title",
    owner: "packages/core/src/session/title.ts (conversationPrompt)",
    substitution:
      "User message framing of title regeneration with recent conversation. Override placeholders: `${text}`, `${currentTitle}`, `${truncatedCurrentTitle}`.",
    requestKinds: ["title"],
    defaultText: PromptDefaults.TITLE_CONVERSATION_TEMPLATE,
    overrideSupported: true,
  },
  {
    id: "subagent.child.framing",
    group: "runner",
    owner: "packages/core/src/tool/plugin/subagent.ts + config/plugin/command.ts",
    substitution:
      "Joined before the prompt of every new subagent child (one ID, both substitution sites): subagent tool new child and command-created child.",
    requestKinds: ["subagent", "command"],
    defaultText: PromptDefaults.SUBAGENT_CHILD_FRAMING,
    overrideSupported: true,
  },
  {
    id: "session.runner.max_steps",
    group: "runner",
    owner: "packages/core/src/session/runner/llm.ts (MAX_STEPS_PROMPT)",
    substitution: "Assistant message appended before the primary request when agent.steps is reached and endsTurnTool is absent.",
    requestKinds: ["primary"],
    defaultText: PromptDefaults.RUNNER_MAX_STEPS_PROMPT,
    overrideSupported: true,
  },
  {
    id: "session.runner.max_steps.codemode_agents",
    group: "runner",
    owner: "packages/core/src/session/runner/llm.ts (stepLimitReached endsTurnTool branch)",
    substitution: "Assistant message at the step limit for structured Code Mode agents; placeholder `${endsTurnTool}`.",
    requestKinds: ["primary"],
    defaultText: PromptDefaults.RUNNER_MAX_STEPS_TOOL_TEMPLATE,
    overrideSupported: true,
  },
  {
    id: "session.runner.output_limit_continue",
    group: "runner",
    owner: "packages/core/src/session/runner/llm.ts (CONTINUE_AFTER_OUTPUT_LIMIT)",
    substitution:
      "SessionEvent.Synthetic text when finish=length and needsContinuation is false after the two-continuation exhaustion check.",
    requestKinds: ["primary"],
    defaultText: PromptDefaults.RUNNER_OUTPUT_LIMIT_CONTINUE,
    overrideSupported: true,
  },
  {
    id: "session.restart.continue",
    group: "runner",
    owner: "packages/core/src/session/execution/restart.ts (CONTINUE_AFTER_SERVER_RESTART)",
    substitution: "SessionEvent.Synthetic text when resuming a session interrupted by a server restart.",
    requestKinds: ["primary"],
    defaultText: PromptDefaults.RESTART_CONTINUE,
    overrideSupported: true,
  },
  {
    id: "tool.codemode_agents.reminder",
    group: "tools",
    owner: "packages/core/src/tool/plugin/codemode-agents.ts (reminderPrompt)",
    substitution:
      "User message sent to a structured Code Mode agent child after a text answer omitted structured_output; placeholder `${OUTPUT_TOOL}` resolves to `structured_output`.",
    requestKinds: ["subagent"],
    defaultText: PromptDefaults.CODEMODE_AGENTS_REMINDER_TEMPLATE,
    overrideSupported: true,
  },
  {
    id: "session.generate.output_tool.description",
    group: "generate",
    owner: "packages/core/src/session/generate.ts (outputTools respond definition)",
    substitution: "Tool definition description of the forced `respond` output tool in generate requests with output.",
    requestKinds: ["generate"],
    defaultText: PromptDefaults.GENERATE_OUTPUT_TOOL_DESCRIPTION,
    overrideSupported: true,
  },
  {
    id: "session.generate.output_tool.error",
    group: "generate",
    owner: "packages/core/src/session/generate.ts (outputTools.execute)",
    substitution:
      "Configured on the forced output tool's execute handler; the generate flow issues one model call and reads the respond call arguments without executing offered tools, so this Tool.Error is unreachable and is not an active wire prompt in the current generate path. Placeholder `${OUTPUT_TOOL}`.",
    requestKinds: ["generate"],
    defaultText: PromptDefaults.GENERATE_OUTPUT_TOOL_ERROR_TEMPLATE,
    overrideSupported: true,
  },
  {
    id: "session.generate.tool_choice_nudge",
    group: "generate",
    owner: "packages/core/src/session/generate.ts (tool choice fallback)",
    substitution:
      "SystemPart appended on the auto toolChoice retry after named tool choice rejection; placeholder `${OUTPUT_TOOL}`.",
    requestKinds: ["generate"],
    defaultText: PromptDefaults.GENERATE_TOOL_CHOICE_NUDGE,
    overrideSupported: true,
  },
  {
    id: "session.compaction.template",
    group: "compaction",
    owner: "packages/core/src/session/compaction.ts (SUMMARY_TEMPLATE)",
    substitution: "Inserted by buildPrompt into the user compaction request message; headings validation derives from the effective template.",
    requestKinds: ["compaction"],
    defaultText: PromptDefaults.COMPACTION_TEMPLATE,
    overrideSupported: true,
  },
  {
    id: "session.compaction.rules",
    group: "compaction",
    owner: "packages/core/src/session/compaction.ts (SUMMARY_RULES)",
    substitution: "Inserted by buildPrompt into the user compaction request message.",
    requestKinds: ["compaction"],
    defaultText: PromptDefaults.COMPACTION_RULES,
    overrideSupported: true,
  },
  {
    id: "session.compaction.nudge",
    group: "compaction",
    owner: "packages/core/src/session/compaction.ts (NUDGE)",
    substitution: "User message retry after a compaction reply omits the required summary template headings.",
    requestKinds: ["compaction"],
    defaultText: PromptDefaults.COMPACTION_NUDGE,
    overrideSupported: true,
  },
  {
    id: "command.init",
    group: "command",
    owner: "packages/core/src/plugin/command.ts + plugin/command/initialize.txt",
    substitution: "Session prompt text of /init; placeholder `${path}` replaced by project directory, `$ARGUMENTS` appended.",
    requestKinds: ["command"],
    defaultText: PromptDefaults.COMMAND_INIT_TEMPLATE,
    overrideSupported: true,
  },
  {
    id: "command.review",
    group: "command",
    owner: "packages/core/src/plugin/command.ts + plugin/command/review.txt",
    substitution: "Session prompt text of /review; `$ARGUMENTS` replaced/appended with user arguments.",
    requestKinds: ["command"],
    defaultText: PromptDefaults.COMMAND_REVIEW_TEMPLATE,
    overrideSupported: true,
  },
  {
    id: "command.automation",
    group: "command",
    owner: "packages/core/src/tool/plugin/automation.ts + plugin/command/automation.txt",
    substitution: "Session prompt text of /automation; `$ARGUMENTS` replaced with user arguments.",
    requestKinds: ["command"],
    defaultText: PromptDefaults.COMMAND_AUTOMATION_TEMPLATE,
    overrideSupported: true,
  },
  {
    id: "goal.kickoff",
    group: "goal",
    owner: "packages/core/src/plugin/goal.ts + plugin/goal/kickoff.txt",
    substitution: "Synthetic/user kickoff message when an active goal is created; placeholder `${objective}`.",
    requestKinds: ["goal"],
    defaultText: PromptDefaults.GOAL_KICKOFF_TEMPLATE,
    overrideSupported: true,
  },
  {
    id: "goal.continuation",
    group: "goal",
    owner: "packages/core/src/plugin/goal.ts + plugin/goal/continuation.txt",
    substitution: "Continuation message after a goal revision; placeholders `${objective}`, `${feedback}`.",
    requestKinds: ["goal"],
    defaultText: PromptDefaults.GOAL_CONTINUATION_TEMPLATE,
    overrideSupported: true,
  },
  {
    id: "goal.reminder",
    group: "goal",
    owner: "packages/core/src/plugin/goal.ts + plugin/goal/reminder.txt",
    substitution: "experimental.step hook reminder message; placeholder `${objective}`.",
    requestKinds: ["goal"],
    defaultText: PromptDefaults.GOAL_REMINDER_TEMPLATE,
    overrideSupported: true,
  },
  {
    id: "goal.judge",
    group: "goal",
    owner: "packages/core/src/plugin/goal.ts + plugin/goal/judge.txt",
    substitution:
      "Judge prompt passed to ctx.session.generate; placeholders `${objective}`, `${background}`, `${paused}`, `${pauseRule}`, `${wait}`.",
    requestKinds: ["goal"],
    defaultText: PromptDefaults.GOAL_JUDGE_TEMPLATE,
    overrideSupported: true,
  },
]

export const definitions: ReadonlyArray<Definition> = [...baseDefinitions, ...PromptToolCatalog.definitions]

export const incompatible: ReadonlyArray<PromptCatalog.Incompatible> = [
  {
    id: "session.system.model.composition.muse_ember",
    requestKinds: SYSTEM_KINDS,
    reason:
      "Derived composition: MetaPlugin applies meta-ember after-first-line then meta append. Edit session.system.model.meta_ember and session.system.model.meta.",
  },
  {
    id: "session.system.model_identity (title)",
    requestKinds: ["title"],
    reason: "Identity SystemPart is intentionally absent from title requests.",
  },
  {
    id: "session.system.opencode_worktree_hint",
    requestKinds: ["primary", "subagent", "compaction", "generate"],
    reason:
      "Dynamic hint variant depends on active tool names (execute vs opencode_session_move); it is not a single static prompt template.",
  },
  {
    id: "agent.compaction.system",
    requestKinds: ["compaction"],
    reason: "Hidden Compaction role has no built-in system; compaction uses the base system and session.compaction.* templates.",
  },
  {
    id: "agent.title.description",
    requestKinds: ["agent"],
    reason: "No built-in description field on the hidden title role; do not invent a default.",
  },
  {
    id: "agent.summary.description",
    requestKinds: ["agent"],
    reason: "No built-in description field on the hidden summary role; do not invent a default.",
  },
  {
    id: "agent.compaction.description",
    requestKinds: ["agent"],
    reason: "No built-in description field on the hidden compaction role; do not invent a default.",
  },
  {
    id: "session.title.conversation.content",
    requestKinds: ["title"],
    reason: "Composed from first-user excerpt and recent user/assistant messages, with a dynamic prefix budget; edit session.title.conversation for framing.",
  },
  {
    id: "session.title.fallback",
    requestKinds: ["title"],
    reason: "Fallback selects messagePrompt on context load failure; edit session.title.message instead.",
  },
  {
    id: "session.generate.explicit_system",
    requestKinds: ["generate"],
    reason:
      "Caller-supplied input.system has no built-in default. With history it is appended after transcript system; in history-less generate (Code Mode llm) it is the sole system[0] and model prompt rules leave it untouched. Explicit user system keeps priority.",
  },
  {
    id: "session.generate.attachment_error",
    requestKinds: ["generate"],
    reason: "Runtime AttachmentError for transient generate attachments; non-catalog error rather than an editable prompt template.",
  },
  {
    id: "session.compaction.prompt.initial",
    requestKinds: ["compaction"],
    reason: "Composed by buildPrompt from session.compaction.template, session.compaction.rules and the compaction_jobs flag; edit those components.",
  },
  {
    id: "session.compaction.prompt.update",
    requestKinds: ["compaction"],
    reason: "Composed by buildPrompt from template/rules and flags; edit session.compaction.template and session.compaction.rules.",
  },
  {
    id: "session.compaction.prompt.legacy_update",
    requestKinds: ["compaction"],
    reason: "Legacy-format update composition derived from buildPrompt; edit template/rules.",
  },
  {
    id: "session.compaction.materials",
    requestKinds: ["compaction"],
    reason: "Generated compact-materials ref-block snapshot from session history/blob store (TASK-06 contract); dynamic JSON block, not an editable template.",
  },
  {
    id: "session.compaction.headings_validation",
    requestKinds: ["compaction"],
    reason: "Derived validation headings from the effective session.compaction.template.",
  },
  {
    id: "goal.judge.pause_rule",
    requestKinds: ["goal"],
    reason: "Composed from current round user messages when present; dynamic judge input, not a static template.",
  },
  {
    id: "goal.judge.background",
    requestKinds: ["goal"],
    reason: "Composed from running background shell list; dynamic judge input.",
  },
  {
    id: "goal.judge.wait",
    requestKinds: ["goal"],
    reason: "Composed when background shells are running; dynamic judge input.",
  },
  {
    id: "goal.judge.verdict_json",
    requestKinds: ["goal"],
    reason: "JSON verdict examples and keys are part of goal.judge; dynamic paused/wait fragments are composed separately.",
  },
  {
    id: "core/date",
    requestKinds: ["instructions"],
    reason: "Instruction source composed from initial/changed live date variants; listed as incompatible with the prompt override store.",
  },
  {
    id: "core/environment",
    requestKinds: ["instructions"],
    reason: "Instruction source composed from live cwd/project/platform/machine variants; incompatible with override store.",
  },
  {
    id: "core/temp-dir",
    requestKinds: ["instructions"],
    reason: "Instruction source with initial/changed/removed variants from live temp path; incompatible with override store.",
  },
  {
    id: "core/agent",
    requestKinds: ["instructions"],
    reason: "Instruction source composed from selected agent instructions and lifecycle active/changed/inactive texts; incompatible with override store.",
  },
  {
    id: "core/secrets",
    requestKinds: ["instructions"],
    reason: "Instruction source composed from live environment-secret list and scope entries; incompatible with override store.",
  },
  {
    id: "core/skill-guidance",
    requestKinds: ["instructions"],
    reason: "Instruction source composed from live available skills list and update deltas; incompatible with override store.",
  },
  {
    id: "core/reference-guidance",
    requestKinds: ["instructions"],
    reason: "Instruction source composed from live project references and update deltas; incompatible with override store.",
  },
  {
    id: "core/mcp-guidance",
    requestKinds: ["instructions"],
    reason: "Instruction source composed from live MCP server instructions and update deltas; incompatible with override store.",
  },
  {
    id: "core/machines/v2",
    requestKinds: ["instructions"],
    reason: "Instruction source composed from live paired machine availability and update deltas; incompatible with override store.",
  },
  {
    id: "core/instructions",
    requestKinds: ["instructions"],
    reason: "Instruction source composed from discovered instruction files and diff updates; incompatible with override store.",
  },
  {
    id: "core/cwd-instructions",
    requestKinds: ["instructions"],
    reason: "Instruction source composed from working-directory instruction files and updates; incompatible with override store.",
  },
  {
    id: "api/<key>",
    requestKinds: ["instructions"],
    reason: "Plugin/session instruction entries are runtime values keyed api/<key>; incompatible with override store.",
  },
  {
    id: "codemode.*",
    requestKinds: ["codemode"],
    reason:
      "Code Mode catalog header/namespace/instruction/job/agents/repl messages are composed from live tool registry and job state; listed as incompatible with override store.",
  },
  {
    id: "tool.codemode_agents.frame",
    requestKinds: ["subagent"],
    reason:
      "Structured Code Mode child wrapper is composed from structured/subagentJoin variant lines and the appended task prompt (including the follow-up structured hint); it is not one static editable template. Edit tool.codemode_agents.reminder for the missing-result reminder instead.",
  },
  {
    id: "tool.codemode_agents.failure.*",
    requestKinds: ["subagent"],
    reason:
      "Runtime validation failures of structured Code Mode agents (schema miss, invalid schema, mismatched result, misuse outside a structured child, interrupted or assistant-call errors) include dynamic session/schema diagnostics; not editable prompt templates.",
  },
  {
    id: "tool.shell.description",
    requestKinds: ["tools"],
    reason:
      "Shell provider description varies with shellName, Code Mode and persistent/join options; the active variant has no single static default.",
  },
  {
    id: "tool.subagent.description",
    requestKinds: ["tools"],
    reason:
      "Subagent provider description includes dynamic available-agent descriptions and wait/join options; not a single static prompt template.",
  },
  {
    id: "tool.opencode_artifact_create.description",
    requestKinds: ["tools"],
    reason:
      "Effective name opencode_artifact_create (namespace opencode): description is composed from live provider prompts; dynamic provider text is not catalog-owned.",
  },
  {
    id: "tool.structured_output.input.*",
    requestKinds: ["subagent"],
    reason:
      "structured_output input schema is supplied per child by the Code Mode agent()/llm() context hook and stored in the child session marker; there is no single static built-in input template. Edit tool.structured_output.description instead.",
  },
  {
    id: "tool.websearch.description",
    requestKinds: ["tools"],
    reason: "Web search description embeds the current year at runtime; not a static editable prompt template.",
  },
  {
    id: "tool.*.codemode_description",
    requestKinds: ["tools"],
    reason: "Code Mode pinned/catalog descriptions are separate tool surfaces derived from registration options; incompatible with prompt overrides.",
  },
  {
    id: "skill.opencode.description",
    requestKinds: ["skills"],
    reason: "Built-in skill descriptions are skill catalog metadata, not editable prompt templates.",
  },
  {
    id: "skill.report.description",
    requestKinds: ["skills"],
    reason: "Built-in skill descriptions are skill catalog metadata, not editable prompt templates.",
  },
  {
    id: "home.memory.description",
    requestKinds: ["instructions"],
    reason: "Home memory description is plugin metadata; incompatible with prompt override store.",
  },
  {
    id: "home.memory.maintenance",
    requestKinds: ["instructions"],
    reason: "Home memory maintenance prompt is plugin/runtime state; incompatible with prompt override store.",
  },
  {
    id: "plugin.opencode_watches.description",
    requestKinds: ["tools"],
    reason: "Provider watch tool descriptions/paused messages are provider plugin metadata; incompatible with prompt override store.",
  },
  {
    id: "runtime.*",
    requestKinds: ["runtime"],
    reason:
      "Non-catalog runtime notices/errors/results (subagent failures, restart notices, image/video notices, attachment notices, preflight overflow, artifact dynamic provider text) are not built-in prompt templates.",
  },
]

const definitionMap = new Map(definitions.map((definition) => [definition.id, definition]))

export const definition = (id: string) => definitionMap.get(id)

export const supportedRequestKinds = Array.from(
  new Set(definitions.flatMap((item) => [...item.requestKinds])),
).toSorted()

export function snapshot(
  values: Readonly<Record<string, string>>,
  available: boolean,
): PromptCatalog.Snapshot {
  const activeValues = available ? values : {}
  return {
    available,
    entries: definitions.map((item) => {
      const override = activeValues[item.id] ?? null
      return {
        id: item.id,
        group: item.group,
        owner: item.owner,
        substitution: item.substitution,
        requestKinds: [...item.requestKinds],
        defaultText: item.defaultText,
        override,
        effectiveText: override ?? item.defaultText,
        overrideSupported: item.overrideSupported,
        ...(item.incompatibility === undefined ? {} : { incompatibility: item.incompatibility }),
      }
    }),
    incompatible: incompatible.map((item) => ({ ...item, requestKinds: [...item.requestKinds] })),
    maxTextLength: PromptCatalog.MAX_TEXT_LENGTH,
  }
}
