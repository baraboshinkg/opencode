import fs from "node:fs/promises"
import path from "node:path"
import { expect } from "bun:test"
import { OpenCode } from "@opencode/client"
import { Job } from "@opencode/core/job"
import { Session } from "@opencode/core/session"
import { Config } from "@opencode/schema/config"
import { AbsolutePath } from "@opencode/schema/schema"
import { Context, Deferred, Effect, Schema } from "effect"
import { ServerFetch } from "../src/fetch"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { startServer } from "./fixture/server"

it.live("returns ordered config entries for the requested directory", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-config-endpoint-")))
    const global = path.join(tmp.path, "global")
    const project = path.join(tmp.path, "project")
    const config = path.join(project, "opencode.json")
    yield* Effect.promise(() =>
      Promise.all([fs.mkdir(global, { recursive: true }), fs.mkdir(project, { recursive: true })]),
    )
    yield* Effect.promise(() =>
      fs.writeFile(
        config,
        JSON.stringify({
          permissions: [
            { action: "shell", resource: "*", effect: "ask" },
            { action: "shell", resource: "git status", effect: "allow" },
          ],
          mcp: { servers: { docs: { type: "remote", url: "https://example.com/mcp" } } },
        }),
      ),
    )
    const server = yield* startServer(global)
    const url = new URL("/api/config", server.base)
    url.searchParams.set("location[directory]", project)
    const response = yield* Effect.promise(() => fetch(url, { headers: server.headers }))
    const body: unknown = yield* Effect.promise(() => response.json())
    const entries = Schema.decodeUnknownSync(Schema.Array(Config.Entry))(body)

    expect(response.status).toBe(200)
    expect(Array.isArray(entries)).toBe(true)
    const document = entries.find(
      (entry): entry is Config.Document => entry.type === "document" && entry.path === config,
    )
    expect(document?.info.permissions).toEqual([
      { action: "shell", resource: "*", effect: "ask" },
      { action: "shell", resource: "git status", effect: "allow" },
    ])
    expect(document?.path).toBe(AbsolutePath.make(config))
    if (!Array.isArray(body)) throw new Error("Expected a config entry array")
    const raw = body.find((entry) => isRecord(entry) && entry["type"] === "document" && entry["path"] === config)
    if (!isRecord(raw) || !isRecord(raw["info"])) throw new Error("Expected a config document")
    expect(raw["info"]).not.toHaveProperty("default_agent")
    expect(raw["info"]).not.toHaveProperty("model")
    const mcp = raw["info"]["mcp"]
    if (!isRecord(mcp) || !isRecord(mcp["servers"]) || !isRecord(mcp["servers"]["docs"]))
      throw new Error("Expected an MCP server config")
    expect(mcp["servers"]["docs"]).not.toHaveProperty("headers")
    expect(mcp["servers"]["docs"]).not.toHaveProperty("oauth")
  }),
)

it.live("updates the global shell without replacing unrelated JSONC", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-config-shells-")))
    const global = path.join(tmp.path, "global")
    const config = path.join(global, "opencode.jsonc")
    yield* Effect.promise(() => fs.mkdir(global, { recursive: true }))
    yield* Effect.promise(() =>
      fs.writeFile(
        config,
        `{
  // keep this comment
  "model": "provider/model",
  "shell": "bash"
}
`,
      ),
    )
    const server = yield* startServer(global)
    const response = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ shell: "/bin/zsh" }),
      }),
    )

    expect(response.status).toBe(204)
    const text = yield* Effect.promise(() => fs.readFile(config, "utf8"))
    expect(text).toContain("// keep this comment")
    expect(text).toContain('"model": "provider/model"')
    expect(text).toContain('"shell": "/bin/zsh"')

    const shells = yield* Effect.promise(() =>
      fetch(new URL("/api/config/shell", server.base), { headers: server.headers }),
    )
    expect(shells.status).toBe(200)
    expect(Array.isArray(yield* Effect.promise(() => shells.json()))).toBe(true)
  }),
)

it.live("returns the background subagents capability and effective location default", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-capabilities-")))
    const global = path.join(tmp.path, "global")
    const disabled = path.join(tmp.path, "disabled")
    const enabled = path.join(tmp.path, "enabled")
    yield* Effect.promise(() =>
      Promise.all([
        fs.mkdir(global, { recursive: true }),
        fs.mkdir(disabled, { recursive: true }),
        fs.mkdir(enabled, { recursive: true }),
      ]),
    )
    yield* Effect.promise(() =>
      Promise.all([
        fs.writeFile(
          path.join(disabled, "opencode.json"),
          JSON.stringify({ experimental: { background_subagents: false } }),
        ),
        fs.writeFile(
          path.join(enabled, "opencode.json"),
          JSON.stringify({ experimental: { background_subagents: true } }),
        ),
      ]),
    )
    const server = yield* startServer(global)
    const capabilities = (directory: string) =>
      Effect.promise(async () => {
        const url = new URL("/api/experimental/capabilities", server.base)
        url.searchParams.set("location[directory]", directory)
        const response = await fetch(url, { headers: server.headers })
        const body: unknown = await response.json()
        return { status: response.status, body }
      })

    const off = yield* capabilities(disabled)
    expect(off.status).toBe(200)
    expect(off.body).toMatchObject({ data: { backgroundSubagents: false, sessionBackgroundSubagents: true } })

    const on = yield* capabilities(enabled)
    expect(on.status).toBe(200)
    expect(on.body).toMatchObject({ data: { backgroundSubagents: true, sessionBackgroundSubagents: true } })
  }),
)

it.live("applies global/project background subagents policy to two new sessions and native promotion", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-background-subagents-config-")))
    const globalDir = path.join(tmp.path, "global")
    const disabledDir = path.join(tmp.path, "disabled")
    const inheritedDir = path.join(tmp.path, "inherited")
    yield* Effect.promise(() =>
      Promise.all([globalDir, disabledDir, inheritedDir].map((dir) => fs.mkdir(dir, { recursive: true }))),
    )
    yield* Effect.promise(() =>
      Promise.all([
        fs.writeFile(
          path.join(globalDir, "opencode.json"),
          JSON.stringify({ experimental: { background_subagents: true } }),
        ),
        fs.writeFile(
          path.join(disabledDir, "opencode.json"),
          JSON.stringify({ experimental: { background_subagents: false } }),
        ),
      ]),
    )

    const { handler, context } = yield* ServerFetch.makeWithContext({
      app: { version: "test" },
      database: { path: path.join(tmp.path, "opencode.db") },
      config: { directory: globalDir, claude: false },
      models: { fetch: false },
      fs: { filewatcher: false },
    })
    const client = OpenCode.make({
      baseUrl: "http://opencode.local",
      fetch: Object.assign(
        (input: string | URL | Request, init?: RequestInit) => handler(new Request(input, init)),
        { preconnect: fetch.preconnect },
      ),
    })
    const jobs = Context.get(context, Job.Service)

    const capability = (directory: string) =>
      Effect.promise(async () => {
        const url = new URL("/api/experimental/capabilities", "http://opencode.local")
        url.searchParams.set("location[directory]", directory)
        const response = await handler(new Request(url))
        return { status: response.status, body: (await response.json()) as unknown }
      })
    const disabledCapability = yield* capability(disabledDir)
    expect(disabledCapability.status).toBe(200)
    expect(disabledCapability.body).toMatchObject({
      data: { backgroundSubagents: false, sessionBackgroundSubagents: true },
    })
    const inheritedCapability = yield* capability(inheritedDir)
    expect(inheritedCapability.status).toBe(200)
    expect(inheritedCapability.body).toMatchObject({
      data: { backgroundSubagents: true, sessionBackgroundSubagents: true },
    })

    const disabledParent = yield* Effect.promise(() => client.session.create({ location: { directory: disabledDir } }))
    const disabledChild = yield* Effect.promise(() => client.session.create({ parentID: disabledParent.id }))
    const inheritedParent = yield* Effect.promise(
      () => client.session.create({ location: { directory: inheritedDir } }),
    )
    const inheritedChild = yield* Effect.promise(() => client.session.create({ parentID: inheritedParent.id }))

    const start = (parentID: Session.ID, childID: Session.ID, gate: Deferred.Deferred<void>) =>
      jobs.start({
        id: childID,
        type: "subagent",
        recovery: {
          kind: "subagent",
          parentSessionID: parentID,
          childSessionID: childID,
          agent: "explore",
          description: "Config policy promotion",
        },
        run: Deferred.await(gate).pipe(Effect.as("done")),
      })

    const disabledGate = yield* Deferred.make<void>()
    yield* start(Session.ID.make(disabledParent.id), Session.ID.make(disabledChild.id), disabledGate)
    expect(yield* jobs.background(disabledChild.id)).toBeUndefined()
    expect(yield* jobs.pendingBackground).toEqual([])

    yield* Effect.promise(() => client.session.update({ sessionID: disabledParent.id, backgroundSubagents: true }))
    expect((yield* Effect.promise(() => client.session.get({ sessionID: disabledParent.id }))).metadata).toMatchObject({
      backgroundSubagents: true,
    })
    const promoted = yield* jobs.background(disabledChild.id)
    expect(promoted).toMatchObject({ id: disabledChild.id, status: "running" })
    if (!promoted?.notificationID) return yield* Effect.die("promoted notification id missing")
    yield* Deferred.succeed(disabledGate, undefined)
    yield* jobs.wait({ id: disabledChild.id })
    yield* jobs.completeBackground(promoted.notificationID)

    const inheritedGate = yield* Deferred.make<void>()
    yield* start(Session.ID.make(inheritedParent.id), Session.ID.make(inheritedChild.id), inheritedGate)
    const inheritedBackground = yield* jobs.background(inheritedChild.id)
    expect(inheritedBackground).toMatchObject({ id: inheritedChild.id, status: "running" })
    if (!inheritedBackground?.notificationID) return yield* Effect.die("inherited notification id missing")
    yield* Deferred.succeed(inheritedGate, undefined)
    yield* jobs.wait({ id: inheritedChild.id })
    yield* jobs.completeBackground(inheritedBackground.notificationID)
  }),
)

it.live("sets and clears the global mcp_apps flag without replacing unrelated JSONC", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-config-mcp-apps-")))
    const global = path.join(tmp.path, "global")
    const config = path.join(global, "opencode.jsonc")
    yield* Effect.promise(() => fs.mkdir(global, { recursive: true }))
    yield* Effect.promise(() =>
      fs.writeFile(
        config,
        `{
  // keep this comment
  "experimental": { "subagent_depth": 2 }
}
`,
      ),
    )
    const server = yield* startServer(global)
    const patch = (mcp_apps: boolean | null) =>
      Effect.promise(() =>
        fetch(new URL("/api/experimental/config", server.base), {
          method: "PATCH",
          headers: { ...server.headers, "content-type": "application/json" },
          body: JSON.stringify({ experimental: { mcp_apps } }),
        }),
      )

    expect((yield* patch(true)).status).toBe(204)
    expect(yield* Effect.promise(() => fs.readFile(config, "utf8"))).toContain("// keep this comment")
    expect((yield* readConfigDoc(server, config))?.info.experimental).toMatchObject({ subagent_depth: 2, mcp_apps: true })

    expect((yield* patch(false)).status).toBe(204)
    expect((yield* readConfigDoc(server, config))?.info.experimental?.mcp_apps).toBe(false)

    expect((yield* patch(null)).status).toBe(204)
    expect(yield* Effect.promise(() => fs.readFile(config, "utf8"))).not.toContain("mcp_apps")
    expect((yield* readConfigDoc(server, config))?.info.experimental?.subagent_depth).toBe(2)
  }),
)

it.live("updates and clears the global title agent model without replacing unrelated JSONC", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-config-title-model-")))
    const global = path.join(tmp.path, "global")
    const config = path.join(global, "opencode.jsonc")
    yield* Effect.promise(() => fs.mkdir(global, { recursive: true }))
    yield* Effect.promise(() =>
      fs.writeFile(
        config,
        `{
  // keep this comment
  "model": "provider/model"
}
`,
      ),
    )
    const server = yield* startServer(global)

    const set = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ agents: { title: { model: "anthropic/claude-haiku-5-5" } } }),
      }),
    )
    expect(set.status).toBe(204)

    const updatedText = yield* Effect.promise(() => fs.readFile(config, "utf8"))
    expect(updatedText).toContain("// keep this comment")
    expect(updatedText).toContain('"model": "provider/model"')
    expect(updatedText).toContain('"anthropic/claude-haiku-5-5"')

    const afterSetDoc = yield* readConfigDoc(server, config)
    expect(afterSetDoc?.info.agents?.title?.model).toMatchObject({
      providerID: "anthropic",
      model: "claude-haiku-5-5",
    })

    const clear = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ agents: { title: { model: null } } }),
      }),
    )
    expect(clear.status).toBe(204)

    const clearedText = yield* Effect.promise(() => fs.readFile(config, "utf8"))
    expect(clearedText).toContain("// keep this comment")
    expect(clearedText).toContain('"model": "provider/model"')
    expect(clearedText).not.toContain('"agents"')

    const afterClearDoc = yield* readConfigDoc(server, config)
    expect(afterClearDoc?.info.agents?.title?.model).toBeUndefined()
  }),
)

it.live("preserves sibling title fields and other agents when clearing agents.title.model", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-config-title-siblings-")))
    const global = path.join(tmp.path, "global")
    const config = path.join(global, "opencode.jsonc")
    yield* Effect.promise(() => fs.mkdir(global, { recursive: true }))
    yield* Effect.promise(() =>
      fs.writeFile(
        config,
        `{
  "agents": {
    "build": { "model": "openai/gpt-5" },
    "title": {
      "model": "anthropic/claude-haiku-5-5",
      "system": "Keep it short"
    }
  }
}
`,
      ),
    )
    const server = yield* startServer(global)

    const clear = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ agents: { title: { model: null } } }),
      }),
    )
    expect(clear.status).toBe(204)

    const doc = yield* readConfigDoc(server, config)
    expect(doc?.info.agents?.title?.model).toBeUndefined()
    expect(doc?.info.agents?.title?.system).toBe("Keep it short")
    expect(doc?.info.agents?.build?.model).toMatchObject({ providerID: "openai", model: "gpt-5" })
  }),
)

it.live("overrides legacy small_model with an empty native title entry when cleared to automatic", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-config-title-legacy-")))
    const global = path.join(tmp.path, "global")
    const config = path.join(global, "opencode.jsonc")
    yield* Effect.promise(() => fs.mkdir(global, { recursive: true }))
    yield* Effect.promise(() =>
      fs.writeFile(
        config,
        `{
  "small_model": "legacy/small"
}
`,
      ),
    )
    const server = yield* startServer(global)

    const before = yield* readConfigDoc(server, config)
    expect(before?.info.agents?.title?.model).toMatchObject({ providerID: "legacy", model: "small" })

    const clear = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ agents: { title: { model: null } } }),
      }),
    )
    expect(clear.status).toBe(204)

    const text = yield* Effect.promise(() => fs.readFile(config, "utf8"))
    expect(text).toContain('"small_model": "legacy/small"')

    const after = yield* readConfigDoc(server, config)
    expect(after?.info.agents?.title?.model).toBeUndefined()
  }),
)

it.live("updates and clears subagent models independently while preserving sibling fields and legacy overrides", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-config-subagent-model-")))
    const global = path.join(tmp.path, "global")
    const config = path.join(global, "opencode.jsonc")
    yield* Effect.promise(() => fs.mkdir(global, { recursive: true }))
    yield* Effect.promise(() =>
      fs.writeFile(
        config,
        `{
  // keep this comment
  "model": "provider/model",
  "agent": {
    "explore": { "model": "legacy/fast" }
  },
  "agents": {
    "reviewer": {
      "mode": "subagent",
      "description": "Review changes"
    }
  }
}
`,
      ),
    )
    const server = yield* startServer(global)

    const setGeneral = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({
          agents: {
            general: { model: "openai/gpt-5#high" },
            reviewer: { model: "anthropic/claude-sonnet-4-6" },
          },
        }),
      }),
    )
    expect(setGeneral.status).toBe(204)

    const afterSet = yield* readConfigDoc(server, config)
    expect(afterSet?.info.agents?.general?.model).toMatchObject({
      providerID: "openai",
      model: "gpt-5",
      variant: "high",
    })
    expect(afterSet?.info.agents?.reviewer?.model).toMatchObject({
      providerID: "anthropic",
      model: "claude-sonnet-4-6",
    })
    expect(afterSet?.info.agents?.reviewer?.description).toBe("Review changes")
    expect(afterSet?.info.agents?.explore?.model).toMatchObject({ providerID: "legacy", model: "fast" })

    const clearExploreAndReviewer = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({
          agents: {
            explore: { model: null },
            reviewer: { model: null },
          },
        }),
      }),
    )
    expect(clearExploreAndReviewer.status).toBe(204)

    const text = yield* Effect.promise(() => fs.readFile(config, "utf8"))
    expect(text).toContain("// keep this comment")
    expect(text).not.toContain('"legacy/fast"')

    const afterClear = yield* readConfigDoc(server, config)
    expect(afterClear?.info.agents?.explore?.model).toBeUndefined()
    expect(afterClear?.info.agents?.reviewer?.model).toBeUndefined()
    expect(afterClear?.info.agents?.reviewer?.description).toBe("Review changes")
    expect(afterClear?.info.agents?.general?.model).toMatchObject({
      providerID: "openai",
      model: "gpt-5",
      variant: "high",
    })
  }),
)

it.live("preserves V1 agent and mode sibling fields when setting or clearing their model", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-config-v1-agent-siblings-")))
    const global = path.join(tmp.path, "global")
    const config = path.join(global, "opencode.jsonc")
    yield* Effect.promise(() => fs.mkdir(global, { recursive: true }))
    yield* Effect.promise(() =>
      fs.writeFile(
        config,
        `{
  "agent": {
    "reviewer": {
      "mode": "subagent",
      "description": "Strict code reviewer",
      "prompt": "Check edge cases",
      "model": "legacy/old"
    },
    "explore": {
      "prompt": "Stay concise",
      "model": "legacy/fast"
    }
  },
  "mode": {
    "audit": {
      "prompt": "Audit security",
      "model": "legacy/audit"
    }
  }
}
`,
      ),
    )
    const server = yield* startServer(global)

    const patchSet = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({
          agents: {
            reviewer: { model: "anthropic/claude-sonnet-4-6#high" },
            explore: { model: null },
            audit: { model: "openai/gpt-5" },
          },
        }),
      }),
    )
    expect(patchSet.status).toBe(204)

    const afterSet = yield* readConfigDoc(server, config)
    expect(afterSet?.info.agents?.reviewer).toMatchObject({
      mode: "subagent",
      description: "Strict code reviewer",
      system: "Check edge cases",
      model: { providerID: "anthropic", model: "claude-sonnet-4-6", variant: "high" },
    })
    expect(afterSet?.info.agents?.explore?.model).toBeUndefined()
    expect(afterSet?.info.agents?.explore?.system).toBe("Stay concise")
    expect(afterSet?.info.agents?.audit).toMatchObject({
      mode: "primary",
      system: "Audit security",
      model: { providerID: "openai", model: "gpt-5" },
    })

    const afterSetText = yield* Effect.promise(() => fs.readFile(config, "utf8"))
    // Edited in place inside the V1 blocks without creating a duplicate native `agents` object.
    expect(afterSetText).not.toContain('"agents"')
    expect(afterSetText).toContain('"variant": "high"')

    const patchClearReviewer = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ agents: { reviewer: { model: null } } }),
      }),
    )
    expect(patchClearReviewer.status).toBe(204)

    const afterClear = yield* readConfigDoc(server, config)
    expect(afterClear?.info.agents?.reviewer?.model).toBeUndefined()
    expect(afterClear?.info.agents?.reviewer?.mode).toBe("subagent")
    expect(afterClear?.info.agents?.reviewer?.description).toBe("Strict code reviewer")
    expect(afterClear?.info.agents?.reviewer?.system).toBe("Check edge cases")

    const afterClearText = yield* Effect.promise(() => fs.readFile(config, "utf8"))
    expect(afterClearText).not.toContain('"agents"')
    expect(afterClearText).not.toContain('"variant"')
  }),
)

it.live("prunes agents block back to pristine file when a newly set subagent model is cleared", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-config-subagent-prune-")))
    const global = path.join(tmp.path, "global")
    const config = path.join(global, "opencode.jsonc")
    yield* Effect.promise(() => fs.mkdir(global, { recursive: true }))
    yield* Effect.promise(() =>
      fs.writeFile(
        config,
        `{
  // keep comment
  "model": "provider/model"
}
`,
      ),
    )
    const server = yield* startServer(global)

    const set = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ agents: { explore: { model: "anthropic/claude-haiku-4-5#low" } } }),
      }),
    )
    expect(set.status).toBe(204)

    const clear = yield* Effect.promise(() =>
      fetch(new URL("/api/experimental/config", server.base), {
        method: "PATCH",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ agents: { explore: { model: null } } }),
      }),
    )
    expect(clear.status).toBe(204)

    const text = yield* Effect.promise(() => fs.readFile(config, "utf8"))
    expect(text).toContain("// keep comment")
    expect(text).not.toContain('"agents"')
  }),
)

function readConfigDoc(server: { base: string; headers: Record<string, string> }, configPath: string) {
  return Effect.gen(function* () {
    const response = yield* Effect.promise(() =>
      fetch(new URL("/api/config", server.base), { headers: server.headers }),
    )
    const entries = Schema.decodeUnknownSync(Schema.Array(Config.Entry))(yield* Effect.promise(() => response.json()))
    return entries.find((entry): entry is Config.Document => entry.type === "document" && entry.path === configPath)
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
