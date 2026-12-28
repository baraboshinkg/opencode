export * as InstructionBuiltIns from "./builtins.js"

import { makeLocationNode } from "@opencode/util/effect/app-node"
import { Context, DateTime, Effect, Layer, Schema } from "effect"
import { Global } from "@opencode/util/global"
import { Location } from "../location.js"
import { Instructions } from "./index.js"

/** A session's working directory as the model writes it, when one is set. */
export interface Cwd {
  /** A path on this server, or `machine:/path` for a paired machine. */
  readonly path: string
  /** The machine holding the directory, when it is not this server. */
  readonly machine?: string
}

export interface Interface {
  /** Loads the built-in instructions, with the session's working directory when it has one. */
  readonly load: (input?: { readonly cwd?: Cwd }) => Effect.Effect<Instructions.List>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/InstructionBuiltIns") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const global = yield* Global.Service
    const location = yield* Location.Service
    return Service.of({
      load: (input) =>
        Effect.succeed(
          Instructions.combine([
            Instructions.make({
              key: Instructions.Key.make("core/date"),
              codec: Schema.toCodecJson(Schema.String),
              read: DateTime.nowAsDate.pipe(Effect.map((date) => date.toDateString())),
              render: {
                initial: (date) => `Сегодняшняя дата: ${date}`,
                changed: (_previous, date) => `Сегодняшняя дата теперь: ${date}`,
              },
            }),
            Instructions.make({
              key: Instructions.Key.make("core/environment"),
              codec: Schema.toCodecJson(Schema.String),
              read: Effect.sync(() =>
                environment(input?.cwd, {
                  directory: location.directory,
                  projectDirectory: location.project.directory,
                  git: location.vcs?.type === "git" ? "да" : "нет",
                  platform: process.platform,
                }),
              ),
              render: {
                initial: (environment) =>
                  ["Вот полезная информация об окружении, в котором вы работаете:", environment].join("\n"),
                changed: (_previous, environment) =>
                  ["Окружение, в котором вы работаете, теперь:", environment].join("\n"),
              },
            }),
            Instructions.make({
              key: Instructions.Key.make("core/temp-dir"),
              codec: Schema.toCodecJson(Schema.String),
              read: Effect.succeed(input?.cwd?.machine ? Instructions.removed : global.tmp),
              render: {
                initial: preferTemporary,
                changed: (_previous, path) => preferTemporary(path),
                removed: (path) =>
                  `Временный каталог сервера ${path} больше не применяется при работе на другой машине.`,
              },
            }),
          ]),
        ),
    })
  }),
)

/**
 * The environment block. A cwd on a paired machine is a different computer, so this server's
 * workspace, repository and platform are left out rather than claimed for it.
 */
function environment(
  cwd: Cwd | undefined,
  local: {
    readonly directory: string
    readonly projectDirectory: string
    readonly git: string
    readonly platform: string
  },
) {
  if (!cwd || (cwd.machine === undefined && cwd.path === local.directory))
    return box([
      `  Рабочий каталог: ${local.directory}`,
      `  Корневой каталог проекта: ${local.projectDirectory}`,
      `  Это git-репозиторий: ${local.git}`,
      `  Платформа: ${local.platform}`,
    ])
  if (cwd.machine)
    return box([
      `  Рабочий каталог: ${cwd.path}`,
      `  Машина: ${cwd.machine}`,
      `  Команды и относительные пути выполняются на ${cwd.machine}, а не на этом сервере.`,
    ])
  return box([`  Рабочий каталог: ${cwd.path}`, `  Платформа: ${local.platform}`])
}

const box = (lines: ReadonlyArray<string>) => ["<env>", ...lines, "</env>"].join("\n")

const preferTemporary = (path: string) =>
  `Предпочитайте ${path} общим системным временным каталогам вроде /tmp; он заранее создан и одобрен для внешнего доступа.`

export const node = makeLocationNode({ service: Service, layer, deps: [Global.node, Location.node] })
