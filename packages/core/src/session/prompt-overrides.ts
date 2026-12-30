export * as PromptOverrides from "./prompt-overrides.js"

import { PromptDefaults } from "./prompt-defaults.js"

const overrides = new Map<string, string>()
let revision = 0

/** Increments whenever the process-local override map changes, so cached catalogs can refresh. */
export function currentRevision() {
  return revision
}

/** Replace the process-local override map with the managed server's persisted values. */
export function setOverrides(values: Readonly<Record<string, string>>) {
  overrides.clear()
  for (const [id, text] of Object.entries(values)) overrides.set(id, text)
  revision += 1
}

export function clearOverrides() {
  overrides.clear()
  revision += 1
}

/** Saved override text for an ID, or undefined when the built-in default is active. */
export function overrideText(id: string): string | undefined {
  return overrides.get(id)
}

/** Effective text for an ID: the saved override when present, otherwise the built-in fallback. */
export function effectiveText(id: string, fallback: string): string {
  return overrides.get(id) ?? fallback
}

/** Substitute `${name}` (and the title source's `${truncate(currentTitle)}`) without re-expanding values. */
export function renderTemplate(template: string, values: Readonly<Record<string, string>>): string {
  return template
    .replace(/\$\{truncate\(currentTitle\)\}/g, () => values.truncatedCurrentTitle ?? values.currentTitle ?? "")
    .replace(/\$\{([A-Za-z0-9_]+)\}/g, (match, key: string) => values[key] ?? match)
}

const agentDescriptions = new Map<string, string>([
  ["build", PromptDefaults.AGENT_BUILD_DESCRIPTION],
  ["general", PromptDefaults.AGENT_GENERAL_DESCRIPTION],
  ["explore", PromptDefaults.AGENT_EXPLORE_DESCRIPTION],
  ["plan", PromptDefaults.AGENT_PLAN_DESCRIPTION],
])

const agentSystems = new Map<string, string>([
  ["explore", PromptDefaults.PROMPT_EXPLORE],
  ["title", PromptDefaults.PROMPT_TITLE],
  ["summary", PromptDefaults.PROMPT_SUMMARY],
])

/** Apply an agent description override only when the configured description is still the built-in default. */
export function agentDescription(agentID: string, description: string | undefined): string | undefined {
  if (description === undefined) return undefined
  const defaultText = agentDescriptions.get(agentID)
  if (defaultText === undefined || description !== defaultText) return description
  return effectiveText(`agent.${agentID}.description`, defaultText)
}

/** Apply a role system override only when agent.system is still the built-in default; explicit config wins. */
export function agentSystem(agentID: string, system: string): string {
  const defaultText = agentSystems.get(agentID)
  if (defaultText === undefined || system !== defaultText) return system
  return effectiveText(`agent.${agentID}.system`, defaultText)
}

/** Plan selected/unselected instructions with managed overrides; explicit configured instructions are untouched. */
export function planInstructions(
  instructions: { readonly selected: string; readonly unselected: string },
  directory: string,
): { readonly selected: string; readonly unselected: string } {
  const selectedDefault = renderTemplate(PromptDefaults.PLAN_SELECTED_TEMPLATE, { directory })
  const selected =
    instructions.selected === selectedDefault
      ? renderTemplate(effectiveText("agent.plan.selected", PromptDefaults.PLAN_SELECTED_TEMPLATE), { directory })
      : instructions.selected
  const unselectedDefault = PromptDefaults.PLAN_UNSELECTED
  const unselected =
    instructions.unselected === unselectedDefault
      ? effectiveText("agent.plan.unselected", PromptDefaults.PLAN_UNSELECTED)
      : instructions.unselected
  return { selected, unselected }
}

export interface SchemaDescription {
  readonly path: string
  readonly text: string
  readonly pointer: ReadonlyArray<string | { readonly index: number }>
}

const joinPath = (prefix: string, key: string) => (prefix ? `${prefix}.${key}` : key)

function walkJsonSchema(
  value: unknown,
  prefix: string,
  pointer: ReadonlyArray<string | { readonly index: number }>,
  visit: (item: SchemaDescription) => void,
) {
  if (value === null || typeof value !== "object") return
  if (Array.isArray(value)) {
    value.forEach((item, index) => walkJsonSchema(item, `${prefix}[]`, [...pointer, { index }], visit))
    return
  }
  const record = value as Record<string, unknown>
  if (typeof record.description === "string")
    visit({ path: prefix || "$", text: record.description, pointer })
  for (const [key, child] of Object.entries(record)) {
    if (key === "description") continue
    if (key === "properties" && child && typeof child === "object" && !Array.isArray(child)) {
      for (const [name, property] of Object.entries(child as Record<string, unknown>)) {
        walkJsonSchema(property, joinPath(prefix, name), [...pointer, "properties", name], visit)
      }
      continue
    }
    if (key === "items" || key === "additionalProperties" || key === "prefixItems") {
      walkJsonSchema(child, `${prefix}[]`, [...pointer, key], visit)
      continue
    }
    if (key === "oneOf" || key === "anyOf") {
      if (Array.isArray(child)) {
        child.forEach((item, index) =>
          walkJsonSchema(item, `${prefix}.oneOf[${index}]`, [...pointer, key, { index }], visit),
        )
      } else walkJsonSchema(child, `${prefix}.oneOf`, [...pointer, key], visit)
      continue
    }
    walkJsonSchema(child, joinPath(prefix, key), [...pointer, key], visit)
  }
}

/** Every description annotation in a JSON schema, with the stable TASK-07-style property path and pointer. */
export function collectSchemaDescriptions(schema: unknown): SchemaDescription[] {
  const items: SchemaDescription[] = []
  walkJsonSchema(schema, "", [], (item) => items.push(item))
  return items
}

function replaceAtPointer(schema: unknown, pointer: ReadonlyArray<string | { readonly index: number }>, text: string) {
  let current: unknown = schema
  for (const step of pointer) {
    if (current === null || typeof current !== "object") return
    if (typeof step === "string") {
      current = (current as Record<string, unknown>)[step]
      continue
    }
    current = Array.isArray(current) ? current[step.index] : undefined
  }
  if (current && typeof current === "object" && !Array.isArray(current))
    (current as Record<string, unknown>).description = text
}

const automationActionVariants = new Map([
  ["0", "prompt"],
  ["1", "code"],
  ["2", "shell"],
])

/**
 * Stable TASK-07 path for a schema-derived tool input description. Automation action variants use
 * `oneOf[prompt|code|shell]`, and the shared trigger `tz` annotation uses one `oneOf[].tz` ID.
 */
export function toolInputPath(tool: string, path: string): string {
  if (tool !== "automation_create" && tool !== "automation_update") return path
  if (/^trigger\.oneOf\[[0-9]+\]\.tz$/u.test(path)) return "trigger.oneOf[].tz"
  const match = /^action\.oneOf\[([0-9]+)\](.*)$/u.exec(path)
  if (match === null) return path
  const label = automationActionVariants.get(match[1] ?? "")
  if (label === undefined) return path
  return `action.oneOf[${label}]${match[2] ?? ""}`
}

/** Apply saved tool description/input annotation overrides to a request's tool definition copy. */
export function applyToolDefinitionOverrides<T extends { readonly name: string; readonly description: string; readonly inputSchema: unknown }>(
  definition: T,
): T {
  const description = effectiveText(`tool.${definition.name}.description`, definition.description)
  const overridesForSchema = collectSchemaDescriptions(definition.inputSchema).flatMap((item) => {
    const saved = overrideText(
      `tool.${definition.name}.input.${toolInputPath(definition.name, item.path)}`,
    )
    return saved === undefined ? [] : [{ ...item, saved }]
  })
  if (description === definition.description && overridesForSchema.length === 0) return definition
  const inputSchema =
    overridesForSchema.length === 0
      ? definition.inputSchema
      : structuredClone(definition.inputSchema)
  for (const item of overridesForSchema) replaceAtPointer(inputSchema, item.pointer, item.saved)
  return { ...definition, description, inputSchema } as T
}
