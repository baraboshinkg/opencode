export * as MachineTools from "./machine.js"

import type { Context } from "@opencode/plugin/effect/plugin"
import { ToolFailure } from "@opencode/ai/effect"
import { randomUUID } from "node:crypto"
import { Effect, Exit, Schema, Stream } from "effect"
import { Environment } from "../../environment/index.js"
import { FileAccess } from "../../file-access.js"
import { FileWrite } from "../../file-write.js"
import { Flag } from "../../flag.js"
import { Machines } from "../../machine/machines.js"
import { Permission } from "../../permission.js"
import { Workspace } from "../../workspace.js"

const ListOutput = Schema.Struct({ machines: Schema.Array(Machines.Info) })

export const FileInput = Schema.Struct({
  from: Schema.String.annotate({
    description:
      "Файл для чтения: путь на машине вроде `gpu:~/data.bin` или на этом сервере вроде `/tmp/data.bin`.",
  }),
  to: Schema.String.annotate({
    description:
      "Куда переместить или скопировать: на машине вроде `pro:/srv/data.bin` или на этом сервере вроде `/tmp/data.bin` (либо `local:~/data.bin`). Его каталог должен существовать; существующий там файл заменяется.",
  }),
})
const FileOutput = Schema.Struct({ from: Schema.String, to: Schema.String })

const Port = Schema.Struct({
  machine: Machines.Name,
  port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 })),
})
export const ForwardInput = Schema.Struct({
  from: Port.annotate({ description: "Машина и loopback-порт для прослушивания" }),
  to: Port.annotate({ description: "Машина и loopback-порт, куда достигает каждое подключение" }),
})
const ForwardOutput = Schema.Struct({ id: Schema.String })
export const UnforwardInput = Schema.Struct({
  id: Schema.String.annotate({ description: "id, возвращённый `machine.forward`" }),
})
const UnforwardOutput = Schema.Struct({ removed: Schema.Boolean })

export const Plugin = {
  id: "opencode.tool.machine",
  effect: Effect.fn("MachineTools.Plugin")(function* (ctx: Context) {
    const environment = yield* Environment.Service
    const machines = yield* Machines.Service
    const access = yield* FileAccess.Service
    const fileWrite = yield* FileWrite.Service
    const permission = yield* Permission.Service
    if (!(yield* Flag.enabled("machines")) || environment.id !== Environment.localID) return

    // Copies a file between two machines directly, or between one machine and this server through the server, with the
    // approvals the file tools ask for: read on the source and edit on the target, and for a move edit on the source too,
    // which is removed once the copy is written.
    const transfer = (input: typeof FileInput.Type, context: FileAccess.Invocation, move: boolean) =>
      Effect.gen(function* () {
        const source = yield* access.resolve({ path: input.from, kind: "file" })
        const target = yield* access.resolve({ path: input.to, kind: "file" })
        if (!source.machine && !target.machine)
          return yield* new ToolFailure({
            message: "At least one path must be on a machine, such as `gpu:~/file`.",
          })
        if (!source.environment.available || !target.environment.available)
          return yield* new ToolFailure({
            message: "This server has no local filesystem; both paths must be on machines.",
          })
        if (source.environment.id === target.environment.id)
          return yield* new ToolFailure({
            message:
              "Source and destination must be on different machines (or one on this server); use the shell tool to copy or move files within one machine.",
          })
        yield* access.authorizeExternal([source, target], context)
        yield* permission.assert({
          action: "read",
          resources: [source.resource],
          save: [FileAccess.always(source)],
          ...Permission.invocation(context),
        })
        yield* fileWrite.authorize(target, context)
        if (move) yield* fileWrite.authorize(source, context)
        const result = {
          output: { from: source.resource, to: target.resource },
          content: `${move ? "Moved" : "Copied"} ${source.resource} to ${target.resource}.`,
        }
        // Two paired workers transfer directly; a workspace sandbox is not a machine on this home, so a transfer with
        // one streams through the server instead.
        if (
          source.machine !== undefined &&
          target.machine !== undefined &&
          !Workspace.isID(source.machine) &&
          !Workspace.isID(target.machine)
        ) {
          yield* machines.copy(
            { machine: source.machine, path: source.absolute },
            { machine: target.machine, path: target.absolute },
          )
          if (move) yield* source.environment.files.remove(source.absolute)
          return result
        }
        yield* relayCopy(source, target, move)
        return result
      }).pipe(
        Effect.mapError((error) =>
          error instanceof ToolFailure
            ? error
            : new ToolFailure({ message: `Unable to ${move ? "move" : "copy"} ${input.from} to ${input.to}`, error }),
        ),
      )

    // Streams a file through this server in chunks, writing a sibling temporary file and moving it into place only once
    // every byte arrived, so a failure or interruption never corrupts an existing destination or leaves partial output.
    // Every target write/append/move is uninterruptible so an outstanding call finishes before onExit removes the temp file.
    const relayCopy = (source: FileAccess.Target, target: FileAccess.Target, move: boolean) =>
      Effect.gen(function* () {
        const sourceKind = yield* Environment.typeFollowing(source.environment.files, source.absolute)
        if (sourceKind !== "file")
          return yield* new ToolFailure({ message: `Source ${source.resource} is a ${sourceKind}, not a file.` })
        const directory = target.environment.path.dirname(target.absolute)
        const directoryKind = yield* Environment.typeFollowing(target.environment.files, directory).pipe(
          Effect.catchTag("Environment.NotFound", () => Effect.succeed(undefined)),
        )
        if (directoryKind !== "directory")
          return yield* new ToolFailure({ message: `Destination directory for ${target.resource} does not exist.` })
        const targetKind = yield* Environment.typeFollowing(target.environment.files, target.absolute).pipe(
          Effect.catchTag("Environment.NotFound", () => Effect.succeed(undefined)),
        )
        if (targetKind === "directory")
          return yield* new ToolFailure({ message: `Destination ${target.resource} is a directory, not a file.` })
        const policy = machines.transferPolicy({ source: source.machine, target: target.machine })
        const readChunk = (offset: number, length: number) =>
          policy.gateRead(
            Effect.map(source.environment.files.read(source.absolute, { offset, length }), (result) => result.bytes),
          )
        // Non-relayed remote sources pipeline up to 3x 1 MiB reads in order (capped at 3 MiB in flight) to keep
        // direct Iroh and WebSocket pipes busy; relayed or local sources paginate dynamically per chunk.
        const nonRelayedRemote = source.machine !== undefined && !policy.relayed()
        const sourceStream = target.environment.files.writeStream ? source.environment.files.stream : undefined
        const chunks = sourceStream
          ? sourceStream(source.absolute)
          : nonRelayedRemote
            ? Environment.readAhead(undefined, readChunk, 3 * 1024 * 1024, policy.chunkBytes)
            : Environment.paginate(undefined, policy.chunkBytes, readChunk)
        if (target.environment.files.writeStream) {
          const write = policy.gateWrite(target.environment.files.writeStream(target.absolute, chunks))
          yield* sourceStream ? policy.gateRead(write) : write
          if (move) yield* source.environment.files.remove(source.absolute)
          return
        }
        const temporary = target.environment.path.join(directory, `.opencode-copy-${randomUUID()}.tmp`)
        let created = false
        let moved = false
        const writeChunk = (bytes: Uint8Array) =>
          policy.gateWrite(
            Effect.uninterruptible(
              Effect.suspend(() => {
                const write = created
                  ? target.environment.files.append(temporary, bytes)
                  : target.environment.files.write(temporary, bytes)
                created = true
                return write
              }),
            ),
          )
        yield* Effect.gen(function* () {
          yield* Stream.runForEach(chunks, writeChunk)
          if (!created) {
            yield* Effect.uninterruptible(
              Effect.suspend(() => {
                created = true
                return target.environment.files.write(temporary, new Uint8Array(0))
              }),
            )
          }
          yield* Effect.uninterruptible(
            target.environment.files
              .move(temporary, target.absolute)
              .pipe(Effect.tap(() => Effect.sync(() => void (moved = true)))),
          )
        }).pipe(
          Effect.onExit((exit) =>
            Exit.isFailure(exit) && created && !moved
              ? target.environment.files.remove(temporary).pipe(Effect.ignore)
              : Effect.void,
          ),
        )
        if (move) yield* source.environment.files.remove(source.absolute)
      })

    // Registered even with no machines, so adding the first one mid-session leaves the tool catalog as it was.
    yield* ctx.tool
      .transform((editor) => {
        editor.namespace({
          name: "machine",
          description:
            "Другие компьютеры, с которыми может работать этот сервер. Посмотрите, какие машины существуют и какие подключены, чтобы выбрать одну или выполнить одно и то же на нескольких. Используйте машину, именуя её в пути вроде `gpu:~/project` для файловых инструментов или как workdir инструмента shell. Копируйте или перемещайте файл между двумя машинами либо между машиной и этим сервером (путь без префикса или `local:...`), либо сопоставляйте порт одной машины с портом другой. Две машины соединяются напрямую для передачи; передача с этим сервером идёт через сервер.",
        })
        editor.add({
          name: "list",
          description:
            "Перечисляет машины: имя (`id`) и `status` каждой: `online` с системой, чипом и версией worker (`os`, `arch`, `version`), `offline`, `unpaired`, пока машина ждёт подключения, либо `incompatible` с `reason`, почему worker отклонён.",
          input: Schema.Struct({}),
          output: ListOutput,
          options: { namespace: "machine", codemode: { idempotent: true } },
          execute: () => Effect.map(machines.list(), (list) => ({ output: { machines: list } })),
        })
        editor.add({
          name: "copy",
          description:
            "Копирует один файл между двумя машинами либо между машиной и этим сервером. Путь именует машину (`gpu:~/data.bin`) или этот сервер (`/tmp/data.bin`, `local:~/data.bin`); две машины передают напрямую, а передача с этим сервером идёт через сервер. Только отдельные файлы, не каталоги.",
          input: FileInput,
          output: FileOutput,
          options: { namespace: "machine", codemode: true },
          execute: (input, context) => transfer(input, context, false),
        })
        editor.add({
          name: "move",
          description:
            "Перемещает один файл между двумя машинами либо между машиной и этим сервером. Путь именует машину (`gpu:~/data.bin`) или этот сервер (`/tmp/data.bin`, `local:~/data.bin`); две машины передают напрямую, а передача с этим сервером идёт через сервер. Источник удаляется после записи копии. Только отдельные файлы, не каталоги.",
          input: FileInput,
          output: FileOutput,
          options: { namespace: "machine", codemode: true },
          execute: (input, context) => transfer(input, context, true),
        })
        editor.add({
          name: "forward",
          description:
            "Сопоставляет loopback-порт одной машины с loopback-портом другой: каждое подключение к `from` достигает `to` напрямую между машинами, пока не вызван `machine.unforward` или одна из машин не отключится. Возвращает id перенаправления.",
          input: ForwardInput,
          output: ForwardOutput,
          options: { namespace: "machine", codemode: true },
          execute: (input, context) =>
            Effect.gen(function* () {
              const from = `${input.from.machine}:${input.from.port}`
              const to = `${input.to.machine}:${input.to.port}`
              yield* permission.assert({
                action: "machine_forward",
                resources: [`${from} ${to}`],
                save: [`${from} ${to}`],
                ...Permission.invocation(context),
              })
              const id = yield* machines.forward(
                { machine: Environment.ID.make(input.from.machine), port: input.from.port },
                { machine: Environment.ID.make(input.to.machine), port: input.to.port },
              )
              return { output: { id }, content: `Forwarding ${from} to ${to} (${id}).` }
            }).pipe(Effect.mapError((error) => new ToolFailure({ message: "Unable to forward the port", error }))),
        })
        editor.add({
          name: "unforward",
          description: "Завершает перенаправление, запущенное `machine.forward`.",
          input: UnforwardInput,
          output: UnforwardOutput,
          options: { namespace: "machine", codemode: true },
          execute: (input) => Effect.map(machines.unforward(input.id), (removed) => ({ output: { removed } })),
        })
      })
      .pipe(Effect.orDie)
  }),
}
