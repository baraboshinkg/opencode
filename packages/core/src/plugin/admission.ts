export * as PluginAdmission from "./admission.js"

import { ConfigPluginSource } from "../config/plugin/source.js"
import { Config } from "../config.js"
import { Location } from "../location.js"
import { ManagedPolicy } from "../managed-policy.js"
import { Npm } from "@opencode/util/npm"
import { FSUtil } from "@opencode/util/fs-util"
import { Info } from "@opencode/schema/plugin"
import { ConfigPlugin } from "@opencode/schema/config/plugin"
import { type Document, type Entry } from "@opencode/schema/config"
import { Effect, Option, Schema } from "effect"
import path from "path"
import { fileURLToPath } from "url"
import { PluginModule } from "./module.js"
import { PluginLegacy } from "./legacy.js"
import { Plugin } from "./service.js"

export class Rejected extends Schema.TaggedError<Rejected>()("PluginAdmission.Rejected", {
  message: Schema.String,
}) {}

export interface Requirement {
  readonly spec: string
  readonly target: string
  readonly config: string
}

export interface Services {
  readonly config: Config.Interface
  readonly location: Location.Interface
  readonly plugins: Plugin.Interface
  readonly fs: FSUtil.Interface
}

/**
 * A project plugin is required when a project-scoped config document explicitly lists it in `plugins`.
 * Auto-discovered `.opencode/plugin(s)` entries are optional, and a project config `-<selector>` directive
 * disables a requirement. The criterion uses the existing config source/policy; it does not infer a
 * mandatory flag that the V1 or V2 plugin schemas do not define.
 */
export function requirements(entries: readonly Entry[], location: Location.Interface) {
  const required = new Map<string, Requirement>()
  for (const entry of entries) {
    if (entry.type !== "document" || !ConfigPluginSource.isProjectDocument(location, entry)) continue
    for (const input of entry.info.plugins ?? []) {
      const directive = directiveDetails(input, entry, location)
      if (directive.type === "remove") {
        if (directive.target === "*") {
          required.clear()
          continue
        }
        for (const [itemKey, item] of required)
          if (removeMatches(directive.target, directive.resolved, itemKey, item)) required.delete(itemKey)
        continue
      }
      if (selector(directive.spec)) continue
      required.set(key(directive.target), {
        spec: directive.spec,
        target: directive.target,
        config: entry.path ?? location.directory,
      })
    }
  }
  return [...required.values()]
}

export const assert = Effect.fn("PluginAdmission.assert")(function* () {
  const config = Option.getOrUndefined(yield* Effect.serviceOption(Config.Service))
  const location = Option.getOrUndefined(yield* Effect.serviceOption(Location.Service))
  const plugins = Option.getOrUndefined(yield* Effect.serviceOption(Plugin.Service))
  const fs = Option.getOrUndefined(yield* Effect.serviceOption(FSUtil.Service))
  if (!config || !location || !plugins || !fs) return
  yield* check({ config, location, plugins, fs })
})

export const check = Effect.fn("PluginAdmission.check")(function* (services: Services) {
  const entries = yield* services.config.entries()
  const required = requirements(entries, services.location)
  if (!required.length) return
  const policies = ManagedPolicy.statements(entries)
  const inventory = yield* services.plugins.list()
  const reasons: string[] = []
  for (const item of required) {
    const matches = inventory.filter((info) => sourceMatches(info.source, item))
    const failed = matches.find((info) => info.state.status === "failed")
    if (failed?.state.status === "failed") {
      reasons.push(
        `required project plugin ${item.spec} (${item.config}) has failed status in V2 plugin inventory: ${failed.state.error}`,
      )
      continue
    }
    if (matches.some((info) => info.state.status === "active")) continue
    const target = path.isAbsolute(item.target)
      ? path.resolve(item.target)
      : yield* Effect.promise(() => Npm.installs(item.spec))
    if (PluginModule.deniedByPolicy(policies, target, item.spec)) {
      reasons.push(`required project plugin ${item.spec} (${item.config}) is blocked by plugin.use policy`)
      continue
    }
    const detail = yield* missingDetail(services.fs, item)
    reasons.push(`required project plugin ${item.spec} (${item.config}) is not active in V2 plugin inventory: ${detail}`)
  }
  if (!reasons.length) return
  return yield* new Rejected({ message: `Unsafe project rejected before agent launch: ${reasons.join("; ")}` })
})

function directiveDetails(input: ConfigPlugin.Plugin, entry: Document, location: Location.Interface) {
  const directory = entry.path ? path.dirname(entry.path) : location.directory
  if (typeof input === "string" && input.startsWith("-")) {
    const target = input.slice(1)
    const resolved = target.startsWith("file://") || target.startsWith("./") || target.startsWith("../")
      ? resolveTarget(target, directory)
      : target
    return { type: "remove" as const, target, spec: input, resolved }
  }
  const spec = typeof input === "string" ? input : input.package
  const target = resolveTarget(spec, directory)
  return { type: "add" as const, spec, target, resolved: target }
}

function resolveTarget(spec: string, directory: string) {
  if (spec.startsWith("file://")) return fileURLToPath(spec)
  if (spec.startsWith("./") || spec.startsWith("../")) return path.resolve(directory, spec)
  return spec
}

function selector(spec: string) {
  return spec === "*" || spec.endsWith(".*") || spec.startsWith("opencode.")
}

function key(target: string) {
  return path.isAbsolute(target) && process.platform === "win32" ? path.resolve(target).toLowerCase() : target
}

function samePath(a: string, b: string) {
  const left = path.resolve(a)
  const right = path.resolve(b)
  return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right
}

function removeMatches(target: string, resolved: string, itemKey: string, item: Requirement) {
  if (target === "*") return true
  if (target.endsWith(".*")) {
    const prefix = target.slice(0, -1)
    return key(item.target).startsWith(prefix) || item.spec.startsWith(prefix)
  }
  const localKey = path.isAbsolute(item.target) ? path.resolve(item.target) : item.target
  const matchesLocal = (value: string) =>
    path.isAbsolute(value) && path.isAbsolute(item.target) && samePath(value, item.target)
  return (
    matchesLocal(target) ||
    matchesLocal(resolved) ||
    key(target) === itemKey ||
    key(resolved) === itemKey ||
    item.spec === target ||
    path.basename(localKey) === target
  )
}

function sourceMatches(source: Info["source"], item: Requirement) {
  if (source.type === "local") return path.isAbsolute(item.target) && samePath(source.path, item.target)
  if (source.type === "package") return source.target === item.spec || source.target === item.target
  return false
}

const missingDetail = Effect.fnUntraced(function* (fs: FSUtil.Interface, item: Requirement) {
  if (!path.isAbsolute(item.target)) {
    return "package is pending, blocked, or not loaded in V2 plugin inventory"
  }
  if (yield* fs.isFile(item.target)) {
    const source = yield* fs.readFileStringSafe(item.target).pipe(Effect.orElseSucceed(() => undefined))
    const legacy = source === undefined ? undefined : PluginLegacy.legacyV1Entrypoint(source)
    if (legacy) return `required legacy V1 entrypoint is incompatible and was not imported: ${legacy}`
    return "configured local plugin path is not a directory and was not loaded by V2"
  }
  if (!(yield* fs.isDir(item.target))) return "configured local plugin path is missing"
  return "pending or not loaded (no active entry in V2 plugin inventory)"
})
