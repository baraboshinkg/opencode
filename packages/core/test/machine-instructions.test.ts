import { describe, expect } from "bun:test"
import { randomBytes } from "node:crypto"
import { Effect, Layer, Option, Schema } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Database } from "@opencode/core/database/database"
import { Environment, makeMemoryDriver } from "@opencode/core/environment/index"
import { Flag } from "@opencode/core/flag"
import { Instructions } from "@opencode/core/instructions/index"
import { Location } from "@opencode/core/location"
import { Join } from "@opencode/core/machine/join"
import { MachineInstructions } from "@opencode/core/machine/instructions"
import { Machines } from "@opencode/core/machine/machines"
import { AbsolutePath } from "@opencode/core/schema"
import { Workspace } from "@opencode/core/workspace"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { location } from "./fixture/location"
import { makeWorker } from "./fixture/machine-worker"
import { it } from "./lib/effect"
import { readInitial, readUpdate } from "./lib/instructions"

const machine = (name: string) => Machines.Info.make({ id: Environment.ID.make(name), status: { type: "offline" } })
const usable = (name: string) => ({ name, availability: "usable" })

const flag = (overrides: string) => Flag.node.replace(Flag.testLayer([], { overrides }))
const localLocation = Location.node.replace(
  Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make("/work") }))),
)

const layer = (overrides: string, list: () => Machines.Info[], environment?: Environment.Interface) =>
  AppNodeBuilder.build(MachineInstructions.node, [
    flag(overrides),
    environment ? Environment.node.replace(Layer.succeed(Environment.Service, environment)) : localLocation,
    Machines.node.replace(
      Layer.mock(Machines.Service, {
        list: () => Effect.succeed(list()),
        caseInsensitive: () => undefined,
        configureRelays: () => {},
        transferPolicy: () => ({
          relayed: () => false,
          chunkBytes: () => Machines.relayPolicy(false, "public").chunkBytes,
          gateRead: (effect) => effect,
          gateWrite: (effect) => effect,
        }),
      }),
    ),
  ])

const load = Effect.gen(function* () {
  const instructions = yield* MachineInstructions.Service
  return yield* instructions.load()
})

// Stands in for the rest of a session's baseline.
const other = Instructions.make<string>({
  key: Instructions.Key.make("test/other"),
  codec: Schema.toCodecJson(Schema.String),
  read: Effect.succeed("Other guidance"),
  render: { initial: (text) => text, changed: (_, text) => text },
})

describe("MachineInstructions", () => {
  it.effect("adds nothing to a session while the flag is off", () =>
    Effect.gen(function* () {
      const instructions = yield* load
      expect(yield* Instructions.read(instructions)).toEqual([
        { key: Instructions.Key.make("core/machines/v2"), value: Instructions.removed },
      ])

      const without = yield* readInitial(other)
      const combined = Instructions.combine([other, instructions])
      expect(yield* readInitial(combined)).toEqual(without)
      expect(yield* readUpdate(combined, without)).toEqual({ values: without.values, text: "", changed: false })
    }).pipe(Effect.provide(layer("-machines", () => [machine("gpu"), machine("pro")]))),
  )

  it.effect("suppresses machine instructions on a workspace sandbox while keeping them on bare server Locations", () =>
    Effect.gen(function* () {
      let sandboxLists = 0
      const sandbox = Environment.workspace(Workspace.ID.make("wrk_sandbox"), makeMemoryDriver())
      const sandboxInstructions = yield* load.pipe(
        Effect.provide(
          layer(
            "machines",
            () => {
              sandboxLists += 1
              return [machine("gpu"), machine("pro")]
            },
            sandbox,
          ),
        ),
      )
      expect(sandboxLists).toBe(0)
      expect((yield* Instructions.read(sandboxInstructions))[0]?.value).toBe(Instructions.removed)
      expect(yield* readInitial(sandboxInstructions)).toEqual({ values: {}, text: "" })

      const bareInitialized = yield* load.pipe(
        Effect.flatMap(readInitial),
        Effect.provide(layer("machines", () => [machine("pro"), machine("box")], Environment.bare())),
      )
      expect(bareInitialized.values).toEqual({ "core/machines/v2": [usable("box"), usable("pro")] })
      expect(bareInitialized.text).toBe(
        [
          "Другие машины доступны: box, pro.",
          "Укажите её в пути, например box:/work/file, для инструментов read, write, edit и patch, а также как workdir инструмента shell, чтобы выполнить команду там. Только перечисленные машины можно указывать в путях; для любого другого хоста используйте инструмент shell (например, ssh). Путь машины абсолютный или начинается с ~/ для домашнего каталога той машины. grep и glob не могут искать на другой машине; вместо этого запустите поиск командой через инструмент shell. Машина может быть офлайн; инструмент сообщит об этом.",
        ].join("\n"),
      )
    }),
  )

  it.effect("adds nothing while there are no machines", () =>
    Effect.gen(function* () {
      const instructions = yield* load
      expect((yield* Instructions.read(instructions))[0]?.value).toBe(Instructions.removed)
      expect(yield* readInitial(instructions)).toEqual({ values: {}, text: "" })
    }).pipe(Effect.provide(layer("machines", () => []))),
  )

  it.effect("names the machines, sorted, with the first one in the example path", () =>
    Effect.gen(function* () {
      const initialized = yield* load.pipe(Effect.flatMap(readInitial))
      expect(initialized.values).toEqual({ "core/machines/v2": [usable("box"), usable("pro")] })
      expect(initialized.text).toBe(
        [
          "Другие машины доступны: box, pro.",
          "Укажите её в пути, например box:/work/file, для инструментов read, write, edit и patch, а также как workdir инструмента shell, чтобы выполнить команду там. Только перечисленные машины можно указывать в путях; для любого другого хоста используйте инструмент shell (например, ssh). Путь машины абсолютный или начинается с ~/ для домашнего каталога той машины. grep и glob не могут искать на другой машине; вместо этого запустите поиск командой через инструмент shell. Машина может быть офлайн; инструмент сообщит об этом.",
        ].join("\n"),
      )
    }).pipe(Effect.provide(layer("machines", () => [machine("pro"), machine("box")]))),
  )

  it.effect("announces added and removed machines as deltas, then the removal of the last one", () => {
    let machines = [machine("gpu")]
    return Effect.gen(function* () {
      const initialized = yield* load.pipe(Effect.flatMap(readInitial))

      machines = [machine("gpu"), machine("pro")]
      const added = yield* readUpdate(yield* load, initialized)
      expect(added.text).toBe("Доступны новые машины в дополнение к ранее перечисленным:\npro")

      machines = [machine("pro")]
      const removed = yield* readUpdate(yield* load, added)
      expect(removed.text).toBe("Следующие машины больше недоступны, их нельзя использовать: gpu.")
      expect(removed.values).toEqual({ "core/machines/v2": [usable("pro")] })

      machines = []
      const instructions = yield* load
      expect((yield* Instructions.read(instructions))[0]?.value).toBe(Instructions.removed)
      expect(yield* readUpdate(instructions, removed)).toEqual({
        values: {},
        text: "Другие машины больше недоступны. Не используйте ранее перечисленные машины.",
        changed: true,
      })
    }).pipe(Effect.provide(layer("machines", () => machines)))
  })

  it.effect("lists the real machines and appends nothing when one connects or its connection is lost", () =>
    Effect.gen(function* () {
      const machines = yield* Machines.Service
      const pro = yield* machines.add("pro")
      const id = yield* machines.add("gpu")
      const waiting = yield* load.pipe(Effect.flatMap(readInitial))
      expect(waiting.text).toBe(
        "Эти машины нельзя использовать, пока кто-то не выполнит действие на той машине или на этом сервере: gpu, pro.",
      )
      const invite = yield* machines.invite(id, { reach: [{ type: "url", url: "https://home.example" }] })
      yield* machines.join({ secret: Option.getOrThrow(Join.decode(invite)).secret, key: randomBytes(32) })
      // The first usable machine restates the list, so the session learns how to name one in a path.
      const initialized = yield* readUpdate(yield* load, waiting)
      expect(initialized.text).toBe(
        [
          "Доступные машины изменились. Этот список заменяет предыдущий список доступных машин.",
          "Другие машины доступны: gpu.",
          "Укажите её в пути, например gpu:/work/file, для инструментов read, write, edit и patch, а также как workdir инструмента shell, чтобы выполнить команду там. Только перечисленные машины можно указывать в путях; для любого другого хоста используйте инструмент shell (например, ssh). Путь машины абсолютный или начинается с ~/ для домашнего каталога той машины. grep и glob не могут искать на другой машине; вместо этого запустите поиск командой через инструмент shell. Машина может быть офлайн; инструмент сообщит об этом.",
          "Эти машины нельзя использовать, пока кто-то не выполнит действие на той машине или на этом сервере: pro.",
        ].join("\n"),
      )
      const unchanged = { values: initialized.values, text: "", changed: false }

      const worker = yield* makeWorker({ connect: (connection) => machines.connect(id, connection) })
      yield* worker.restore
      expect(yield* machines.list()).toEqual([
        Machines.Info.make({ id, status: { type: "online", os: "linux", arch: "x64" } }),
        Machines.Info.make({ id: pro, status: { type: "unpaired" } }),
      ])
      expect(yield* readUpdate(yield* load, initialized)).toEqual(unchanged)

      yield* worker.cut
      expect(yield* machines.list()).toEqual([
        Machines.Info.make({ id, status: { type: "offline" } }),
        Machines.Info.make({ id: pro, status: { type: "unpaired" } }),
      ])
      expect(yield* readUpdate(yield* load, initialized)).toEqual(unchanged)
    }).pipe(
      Effect.provide(
        AppNodeBuilder.build(LayerNode.group([Database.node, Machines.node, MachineInstructions.node]), [
          flag("machines"),
          localLocation,
        ]),
      ),
    ),
  )
})
