export * as MachineInstructions from "./instructions.js"

import { makeLocationNode } from "@opencode/util/effect/app-node"
import { Context, Effect, Layer, Schema } from "effect"
import { Environment } from "../environment/index.js"
import { Flag } from "../flag.js"
import { Instructions } from "../instructions/index.js"
import { Machines } from "./machines.js"

// An online and an offline machine are one entry, so a connection that drops and returns appends nothing; a call on an
// offline machine says so. Only a machine that needs someone to act, one not yet joined or refused, is listed apart.
const Entry = Schema.Struct({ name: Schema.String, availability: Schema.Literals(["usable", "needs-you"]) })
type Entry = typeof Entry.Type

const NEEDS_YOU = "нельзя использовать, пока кто-то не выполнит действие на той машине или на этом сервере"

const named = (entries: ReadonlyArray<Entry>, availability: Entry["availability"]) =>
  entries.filter((entry) => entry.availability === availability).map((entry) => entry.name)

const render = (entries: ReadonlyArray<Entry>) => {
  const usable = named(entries, "usable")
  const blocked = named(entries, "needs-you")
  return [
    ...(usable.length === 0
      ? []
      : [
          `Другие машины доступны: ${usable.join(", ")}.`,
          `Укажите её в пути, например ${usable[0]}:/work/file, для инструментов read, write, edit и patch, а также как workdir инструмента shell, чтобы выполнить команду там. Только перечисленные машины можно указывать в путях; для любого другого хоста используйте инструмент shell (например, ssh). Путь машины абсолютный или начинается с ~/ для домашнего каталога той машины. grep и glob не могут искать на другой машине; вместо этого запустите поиск командой через инструмент shell. Машина может быть офлайн; инструмент сообщит об этом.`,
        ]),
    ...(blocked.length === 0 ? [] : [`Эти машины ${NEEDS_YOU}: ${blocked.join(", ")}.`]),
  ].join("\n")
}

const REPLACED = "Доступные машины изменились. Этот список заменяет предыдущий список доступных машин."

const delta = Instructions.listUpdate<Entry>({
  key: (entry) => entry.name,
  changed: (previous, current) => previous.availability !== current.availability,
  entries: (entries) =>
    entries.map((entry) => (entry.availability === "usable" ? entry.name : `${entry.name} (${NEEDS_YOU})`)),
  render,
  text: {
    replaced: REPLACED,
    added: "Доступны новые машины в дополнение к ранее перечисленным:",
    changed:
      "Следующие машины изменились. Каждая запись заменяет ранее перечисленную машину с тем же именем:",
    removed: (names) => `Следующие машины больше недоступны, их нельзя использовать: ${names}.`,
  },
})

// A session that has had no usable machine was never told how to name one in a path, so the first usable machine
// restates the whole list.
const update = (previous: ReadonlyArray<Entry>, current: ReadonlyArray<Entry>) =>
  named(previous, "usable").length === 0 && named(current, "usable").length > 0
    ? [REPLACED, render(current)].join("\n")
    : delta(previous, current)

export interface Interface {
  /** Lists the machines a tool path can name, when the `machines` flag is on. */
  readonly load: () => Effect.Effect<Instructions.List>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/MachineInstructions") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const environment = yield* Environment.Service
    const flags = yield* Flag.Service
    const machines = yield* Machines.Service

    return Service.of({
      load: Effect.fn("MachineInstructions.load")(function* () {
        const enabled = environment.id === Environment.localID && (yield* flags.enabled("machines"))
        const entries = enabled
          ? (yield* machines.list())
              .map(
                (machine): Entry => ({
                  name: machine.id,
                  availability:
                    machine.status.type === "unpaired" || machine.status.type === "incompatible"
                      ? "needs-you"
                      : "usable",
                }),
              )
              .toSorted((left, right) => left.name.localeCompare(right.name))
          : []
        return Instructions.make<ReadonlyArray<Entry>>({
          // v2: the stored value went from names to entries, and an old one does not decode as the new.
          key: Instructions.Key.make("core/machines/v2"),
          codec: Schema.toCodecJson(Schema.Array(Entry)),
          read: Effect.succeed(entries.length > 0 ? entries : Instructions.removed),
          render: {
            initial: render,
            changed: update,
            removed: () => "Другие машины больше недоступны. Не используйте ранее перечисленные машины.",
          },
        })
      }),
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [Environment.node, Flag.node, Machines.node],
})
