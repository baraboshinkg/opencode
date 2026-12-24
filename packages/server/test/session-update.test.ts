import { expect } from "bun:test"
import { Session } from "@opencode/schema/session"
import { Effect, Schema } from "effect"
import { it } from "../../core/test/lib/effect"
import { ServerFetch } from "../src/fetch"

const SessionResponse = Schema.Struct({ data: Schema.toEncoded(Session.Info) })
const SessionsResponse = Schema.Struct({ data: Schema.Array(Schema.toEncoded(Session.Info)) })

const makeRequest = Effect.fn(function* () {
  const handler = yield* ServerFetch.make({
    app: { version: "test" },
    database: { path: ":memory:" },
    fs: { filewatcher: false },
    models: { fetch: false },
  })
  return (path: string, method: string, body?: unknown) =>
    Effect.promise(async () => {
      const response = await handler(
        new Request(`http://opencode.local${path}`, {
          method,
          headers: { "content-type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      )
      expect(response.status).toBe(method === "PATCH" ? 204 : 200)
      return response.status === 204 ? undefined : response.json()
    })
})

it.live("updates session metadata through PATCH", () =>
  Effect.gen(function* () {
    const request = yield* makeRequest()
    const created = Schema.decodeUnknownSync(SessionResponse)(
      yield* request("/api/session", "POST", { metadata: { source: "create", stale: true } }),
    )
    yield* request(`/api/session/${created.data.id}`, "PATCH", { metadata: { source: "patch" } })
    const updated = Schema.decodeUnknownSync(SessionResponse)(yield* request(`/api/session/${created.data.id}`, "GET"))

    expect(updated.data.metadata).toEqual({ source: "patch" })
  }).pipe(Effect.scoped),
)

it.live("archives and unarchives a session through PATCH", () =>
  Effect.gen(function* () {
    const request = yield* makeRequest()
    const created = Schema.decodeUnknownSync(SessionResponse)(yield* request("/api/session", "POST", {}))
    const get = () =>
      request(`/api/session/${created.data.id}`, "GET").pipe(
        Effect.map((body) => Schema.decodeUnknownSync(SessionResponse)(body).data),
      )
    const listed = (archived: boolean) =>
      request(`/api/session?archived=${archived}`, "GET").pipe(
        Effect.map((body) => Schema.decodeUnknownSync(SessionsResponse)(body).data.map((item) => item.id)),
      )

    yield* request(`/api/session/${created.data.id}`, "PATCH", { archived: true })
    expect((yield* get()).time.archived).toBeNumber()
    expect(yield* listed(true)).toContain(created.data.id)
    expect(yield* listed(false)).not.toContain(created.data.id)

    yield* request(`/api/session/${created.data.id}`, "PATCH", { archived: false })
    expect((yield* get()).time.archived).toBeUndefined()
    expect(yield* listed(false)).toContain(created.data.id)
  }).pipe(Effect.scoped),
)

it.live("sets and preserves session background subagents overrides through PATCH", () =>
  Effect.gen(function* () {
    const handler = yield* ServerFetch.make({
      app: { version: "test" },
      database: { path: ":memory:" },
      fs: { filewatcher: false },
      models: { fetch: false },
    })
    const request = (path: string, method: string, body?: unknown) =>
      Effect.promise(() =>
        handler(
          new Request(`http://opencode.local${path}`, {
            method,
            headers: { "content-type": "application/json" },
            body: body === undefined ? undefined : JSON.stringify(body),
          }),
        ),
      )
    const createdResponse = yield* request("/api/session", "POST", { metadata: { source: "create" } })
    expect(createdResponse.status).toBe(200)
    const created = Schema.decodeUnknownSync(SessionResponse)(yield* Effect.promise(() => createdResponse.json()))
    const get = Effect.fn(function* () {
      const response = yield* request(`/api/session/${created.data.id}`, "GET")
      expect(response.status).toBe(200)
      return Schema.decodeUnknownSync(SessionResponse)(yield* Effect.promise(() => response.json())).data
    })

    const enabled = yield* request(`/api/session/${created.data.id}`, "PATCH", { backgroundSubagents: true })
    expect(enabled.status).toBe(204)
    expect((yield* get()).metadata).toEqual({ source: "create", backgroundSubagents: true })

    const replaced = yield* request(`/api/session/${created.data.id}`, "PATCH", {
      metadata: { source: "patch" },
      backgroundSubagents: false,
    })
    expect(replaced.status).toBe(204)
    expect((yield* get()).metadata).toEqual({ source: "patch", backgroundSubagents: false })

    const preserved = yield* request(`/api/session/${created.data.id}`, "PATCH", { backgroundSubagents: true })
    expect(preserved.status).toBe(204)
    expect((yield* get()).metadata).toEqual({ source: "patch", backgroundSubagents: true })

    const secondResponse = yield* request("/api/session", "POST", { metadata: { source: "second" } })
    expect(secondResponse.status).toBe(200)
    const second = Schema.decodeUnknownSync(SessionResponse)(yield* Effect.promise(() => secondResponse.json()))
    const secondPatch = yield* request(`/api/session/${second.data.id}`, "PATCH", { backgroundSubagents: false })
    expect(secondPatch.status).toBe(204)
    const secondGet = yield* request(`/api/session/${second.data.id}`, "GET")
    expect(secondGet.status).toBe(200)
    expect(Schema.decodeUnknownSync(SessionResponse)(yield* Effect.promise(() => secondGet.json())).data.metadata).toEqual(
      { source: "second", backgroundSubagents: false },
    )
    expect((yield* get()).metadata).toEqual({ source: "patch", backgroundSubagents: true })

    const invalid = yield* request(`/api/session/${created.data.id}`, "PATCH", { backgroundSubagents: "yes" })
    expect(invalid.status).toBe(400)
    expect((yield* get()).metadata).toEqual({ source: "patch", backgroundSubagents: true })

    const missing = yield* request("/api/session/ses_missing", "PATCH", { backgroundSubagents: true })
    expect(missing.status).toBe(404)
  }).pipe(Effect.scoped),
)
