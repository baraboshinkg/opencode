import { describe, expect, test } from "bun:test"
import { BackgroundSubagents } from "@opencode/core/background-subagents"
import { Document, Info } from "@opencode/schema/config"
import { Schema } from "effect"

const info = Schema.decodeUnknownSync(Info)
const document = (background_subagents?: boolean) =>
  new Document({
    type: "document",
    info: info({ ...(background_subagents === undefined ? {} : { experimental: { background_subagents } }) }),
  })

describe("BackgroundSubagents policy", () => {
  test("resolves the CORE-A session → project → global → env → default chain", () => {
    expect(BackgroundSubagents.resolve({ entries: [], env: {} })).toEqual({ enabled: false, source: "default" })

    expect(
      BackgroundSubagents.resolve({
        entries: [document(false)],
        env: { OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS: "true" },
      }),
    ).toEqual({ enabled: false, source: "config" })

    expect(
      BackgroundSubagents.resolve({
        entries: [document(false), document(true)],
        env: { OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS: "false" },
      }),
    ).toEqual({ enabled: true, source: "config" })

    expect(
      BackgroundSubagents.resolve({
        metadata: { backgroundSubagents: false },
        entries: [document(true), document(true)],
        env: {
          OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS: "true",
          OPENCODE_EXPERIMENTAL: "true",
        },
      }),
    ).toEqual({ enabled: false, source: "session" })

    expect(
      BackgroundSubagents.resolve({
        metadata: { backgroundSubagents: true },
        entries: [document(false), document(false)],
        env: {
          OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS: "false",
          OPENCODE_EXPERIMENTAL: "false",
        },
      }),
    ).toEqual({ enabled: true, source: "session" })
  })

  test("uses only explicit booleans and distinguishes absence from false", () => {
    expect(
      BackgroundSubagents.resolve({
        metadata: { backgroundSubagents: "true" },
        entries: [document(undefined)],
        env: {},
      }),
    ).toEqual({ enabled: false, source: "default" })

    expect(
      BackgroundSubagents.resolve({
        entries: [document(undefined)],
        env: { OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS: "invalid", OPENCODE_EXPERIMENTAL: "true" },
      }),
    ).toEqual({ enabled: true, source: "env_experimental" })

    expect(
      BackgroundSubagents.resolve({
        entries: [document(undefined)],
        env: { OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS: "false" },
      }),
    ).toEqual({ enabled: false, source: "env_background_subagents" })
  })

  test("accepts the documented environment aliases", () => {
    for (const value of ["true", "yes", "on", "1", "y", " TRUE "]) expect(BackgroundSubagents.parseEnv(value)).toBe(true)
    for (const value of ["false", "no", "off", "0", "n", " FALSE "]) expect(BackgroundSubagents.parseEnv(value)).toBe(false)
    expect(BackgroundSubagents.parseEnv(undefined)).toBeUndefined()
    expect(BackgroundSubagents.parseEnv("maybe")).toBeUndefined()
  })

  test("an absent or false capability disables every policy path", () => {
    for (const capabilities of [{}, { sessionBackgroundSubagents: false }]) {
      expect(
        BackgroundSubagents.resolve({
          metadata: { backgroundSubagents: true },
          entries: [document(true)],
          env: { OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS: "true" },
          capabilities,
        }),
      ).toEqual({ enabled: false, source: "capability" })
    }
    expect(
      BackgroundSubagents.resolve({
        metadata: { backgroundSubagents: true },
        capabilities: { sessionBackgroundSubagents: true },
      }),
    ).toEqual({ enabled: true, source: "session" })
  })
})
