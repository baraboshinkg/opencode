export * as OpenCodeTools from "./opencode.js"

import { SystemPart, ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { Model } from "@opencode/schema/model"
import { AbsolutePath } from "@opencode/schema/schema"
import { Session } from "@opencode/schema/session"
import { FSUtil } from "@opencode/util/fs-util"
import { Effect, Schema } from "effect"
import { toolFailure } from "../runtime.js"
import { Environment } from "../../environment/index.js"
import { FileAccess } from "../../file-access.js"
import { Git } from "../../git.js"
import { Permission } from "../../permission.js"
import { Worktree } from "../../worktree.js"

export const RenameInput = Schema.Struct({
  sessionID: Schema.optionalKey(Session.ID).annotate({ description: "Опустите, чтобы переименовать текущую сессию." }),
  title: Schema.String.check(Schema.isMinLength(1)).annotate({ description: "Новый заголовок сессии." }),
})

const RenameOutput = Schema.Struct({ sessionID: Session.ID, title: Schema.String })

export const MoveInput = Schema.Struct({
  sessionID: Schema.optionalKey(Session.ID).annotate({ description: "Опустите, чтобы переместить текущую сессию." }),
  directory: Schema.String.annotate({
    description: "Целевой каталог относительно каталога целевой сессии или абсолютный путь. Поддерживает ~.",
  }),
})

const MoveOutput = Schema.Struct({ sessionID: Session.ID, directory: AbsolutePath })

export const WorktreeCreateInput = Schema.Struct({
  name: Schema.Trim.check(Schema.isNonEmpty()).annotate({ description: "Имя worktree." }),
})

export const WorktreeRemoveInput = Schema.Struct({
  directory: AbsolutePath.check(Schema.isMinLength(1)).annotate({
    description: "Абсолютный путь worktree для удаления.",
  }),
  force: Schema.optionalKey(Schema.Boolean).annotate({
    description: "Отбросить изменённые и неотслеживаемые файлы. Задавайте только когда пользователь подтвердил принудительное удаление.",
  }),
})

const WorktreeRemoveOutput = Schema.Struct({ directory: AbsolutePath, removed: Schema.Boolean })

export const ModelsInput = Schema.Struct({
  query: Schema.optionalKey(Schema.String).annotate({
    description: "Текст для поиска в именах и ID моделей.",
  }),
  provider: Schema.optionalKey(Schema.String).annotate({
    description: "ID или имя провайдера для фильтрации. Сначала проверяйте своего провайдера.",
  }),
  type: Schema.optionalKey(Schema.Literals(["chat", "image", "video", "decision"])).annotate({
    description: [
      'Какой тип моделей перечислить. По умолчанию "chat".',
      '"chat": языковая модель (LLM). Управляет сессиями, агентами и субагентами, может вызывать инструменты.',
      '"image": генерирует или редактирует изображения по запросу. Не может общаться или вызывать инструменты.',
      '"video": генерирует видео по запросу. Не может общаться или вызывать инструменты.',
      '"decision": классификатор, отвечающий на вопросы вероятностями, для инструмента classify. Не может общаться или вызывать инструменты.',
    ].join("\n"),
  }),
  all: Schema.optionalKey(Schema.Boolean).annotate({
    description: "Включить предыдущие версии каждого семейства моделей. По умолчанию указана только новейшая версия.",
  }),
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))).annotate({
    description: "Максимальное число возвращаемых моделей. По умолчанию 20.",
  }),
  offset: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))).annotate({
    description: "Сколько моделей пропустить для постраничного просмотра результатов.",
  }),
})

const ModelEntry = Schema.Struct({
  id: Schema.String.annotate({ description: "providerID/modelID" }),
  name: Schema.String,
  released: Model.Info.fields.time.fields.released.annotate({
    description: "Дата выпуска как Unix-время в миллисекундах или 0, если неизвестна.",
  }),
  variants: Schema.Array(Model.VariantID),
  cost: Model.Info.fields.cost.annotate({ description: "Цены в долларах США за миллион токенов." }),
  status: Model.Info.fields.status,
})

const ModelsOutput = Schema.Struct({
  total: Schema.Int.annotate({ description: "Число подходящих моделей на всех страницах." }),
  next: Schema.NullOr(Schema.Int).annotate({ description: "Смещение следующей страницы или null на последней." }),
  providers: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      models: Schema.Array(ModelEntry).annotate({ description: "Новейшие первыми." }),
    }),
  ).annotate({ description: "Подходящие модели, сгруппированные по провайдеру. Ваш провайдер идёт первым." }),
})

export const Plugin = {
  id: "opencode.tools",
  effect: Effect.fn("OpenCodeTools.Plugin")(function* (ctx: Context) {
    const access = yield* FileAccess.Service
    const permission = yield* Permission.Service
    const environment = yield* Environment.Service
    const hook = (event: SessionHooks["context"]) =>
      Effect.sync(() => {
        if (!environment.local) return
        const text =
          "execute" in event.tools
            ? "Когда вы создаёте worktree вне текущего рабочего каталога и собираетесь использовать его как основной рабочий каталог, рассмотрите вызов `execute` с `tools.opencode.session.move`, чтобы сделать worktree рабочим каталогом сессии."
            : "opencode_session_move" in event.tools
              ? "Когда вы создаёте worktree вне текущего рабочего каталога и собираетесь использовать его как основной рабочий каталог, рассмотрите вызов `opencode_session_move`, чтобы сделать worktree рабочим каталогом сессии."
              : undefined
        if (text) event.system.push(SystemPart.make(text))
      })
    yield* ctx.session.hook("context", hook)
    yield* ctx.session.hook("compaction", hook)
    yield* ctx.session.hook("generate", hook)
    yield* ctx.tool
      .transform((draft) => {
        draft.namespace({
          name: "opencode",
          description:
            "Инструменты для управления самим OpenCode: работа с сессиями и worktree, поиск доступных моделей и чтение ресурсов MCP.",
        })
        draft.add({
          name: "rename",
          description:
            "Переименовывает сессию; опустите sessionID, чтобы переименовать текущую сессию. Используйте короткий конкретный заголовок, обобщающий выполняемую работу.",
          input: RenameInput,
          output: RenameOutput,
          options: { namespace: "opencode.session", codemode: true },
          execute: (input, context) => {
            const sessionID = input.sessionID ?? context.sessionID
            const title = input.title.trim()
            if (!title) return Effect.fail(new ToolFailure({ message: "Session title must not be empty" }))
            return ctx.session.update({ sessionID, title }).pipe(
              Effect.as({
                output: { sessionID, title },
                content: `Renamed session ${sessionID} to ${title}.`,
              }),
              Effect.mapError((error) => new ToolFailure({ message: `Unable to rename session ${sessionID}`, error })),
            )
          },
        })
        // Worktrees and directory-based session moves require the server's local host filesystem,
        // so non-local environments (workspace sandboxes and bare runtimes) never register them.
        if (environment.local) {
          draft.add({
            name: "move",
          description:
            "Перемещает сессию в другой каталог; опустите sessionID, чтобы переместить текущую сессию. Текущая сессия перемещается на следующей безопасной границе; не запускайте зависящие от нового каталога инструменты в том же вызове execute.",
            input: MoveInput,
            output: MoveOutput,
            options: { namespace: "opencode.session", codemode: { pinned: true } },
            execute: (input, context) =>
              Effect.gen(function* () {
                const sessionID = input.sessionID ?? context.sessionID
                const session = yield* ctx.session.get({ sessionID })
                // A workspace session's `workspaceID` is what confines its paths. Moving it would quietly
                // strip that and leave it resolving against this server's filesystem.
                if (session.location.workspaceID !== undefined)
                  return yield* new ToolFailure({
                    message: `Unable to move session ${sessionID}: a session in a workspace environment cannot change directories.`,
                  })
                const directory = AbsolutePath.make(
                  FileAccess.resolvePath(session.location.directory, input.directory.trim()),
                )
                // The destination becomes the session's internal directory, so leaving the project
                // needs the same approval as reaching outside it. The project's own worktrees don't.
                const target = yield* access.resolve({ path: directory, kind: "directory" })
                const worktrees = target.externalDirectory
                  ? yield* ctx.worktree.list({ projectID: ctx.location.project.id })
                  : []
                if (!worktrees.some((worktree) => FSUtil.contains(worktree.directory, directory)))
                  yield* access.authorizeExternal([target], context)
                yield* ctx.session.move({
                  sessionID,
                  directory,
                  delivery: "steer",
                })
                return {
                  output: { sessionID, directory },
                  content: `Moved session ${sessionID} to ${directory}.`,
                }
              }).pipe(Effect.mapError(toolFailure(`Unable to move session to ${input.directory}`))),
          })
          draft.add({
            name: "worktree_create",
            description: "Создаёт именованный worktree и возвращает его каталог.",
            input: WorktreeCreateInput,
            output: Worktree.Info,
            options: { namespace: "opencode", codemode: { pinned: true } },
            execute: (input) =>
              ctx.worktree.create({ projectID: ctx.location.project.id, name: input.name }).pipe(
                Effect.map((output) => ({ output, content: `Created worktree in ${output.directory}.` })),
                Effect.mapError(
                  (error) => new ToolFailure({ message: `Unable to create worktree ${input.name}`, error }),
                ),
              ),
          })
          draft.add({
            name: "worktree_list",
            description: "Перечисляет worktree репозитория.",
            input: Schema.Struct({}),
            output: Schema.Struct({ worktrees: Worktree.List }),
            options: { namespace: "opencode", codemode: { pinned: true, idempotent: true } },
            execute: () => {
              const projectID = ctx.location.project.id
              return ctx.worktree.refresh({ projectID }).pipe(
                Effect.flatMap(() => ctx.worktree.list({ projectID })),
                Effect.map((worktrees) => ({ output: { worktrees } })),
                Effect.mapError((error) => new ToolFailure({ message: "Unable to list worktrees", error })),
              )
            },
          })
          draft.add({
            name: "worktree_remove",
            description:
              "Удаляет worktree. Расположение репозитория выбирает конфигурацию; directory указывает удаляемый worktree.",
            input: WorktreeRemoveInput,
            output: WorktreeRemoveOutput,
            options: { namespace: "opencode", codemode: { pinned: true }, permission: "edit" },
            execute: (input, context) =>
              Effect.gen(function* () {
                // Removing a worktree deletes files, so it requires the same approval as editing them.
                const target = yield* access.resolve({ path: input.directory, kind: "directory" })
                yield* permission.assert({
                  action: "edit",
                  resources: [target.resource],
                  save: [FileAccess.always(target)],
                  ...Permission.invocation(context),
                })
                yield* ctx.worktree
                  .remove({
                    projectID: ctx.location.project.id,
                    directory: target.absolute,
                    force: input.force ?? false,
                  })
                  .pipe(Effect.mapError((error) => new ToolFailure({ message: removeFailure(target.absolute, error) })))
                return {
                  output: { directory: target.absolute, removed: true },
                  content: `Removed worktree ${target.absolute}.`,
                }
              }).pipe(Effect.mapError(toolFailure(`Unable to remove worktree ${input.directory}`))),
          })
        }
        draft.add({
          name: "models",
          description:
            "Ищет доступные для использования модели. Используйте, чтобы превратить упомянутое пользователем имя модели в точную ссылку для инструмента, принимающего модель. Сначала проверяйте своего провайдера. Предпочитайте стандартное предложение, если пользователь явно не просит другой уровень. При наличии цен используйте их для сравнения стоимости; отсутствие цены не означает бесплатность.",
          input: ModelsInput,
          output: ModelsOutput,
          options: { namespace: "opencode", codemode: { idempotent: true } },
          execute: (input, context) =>
            Effect.gen(function* () {
              const offset = input.offset ?? 0
              const limit = input.limit ?? 20
              const own = (yield* ctx.session.get({ sessionID: context.sessionID })).model?.providerID
              const terms = input.query?.toLowerCase().split(/\s+/).filter(Boolean) ?? []
              const names = new Map((yield* ctx.provider.list()).data.map((provider) => [provider.id, provider.name]))
              const provider = input.provider?.toLowerCase()
              const matching = (yield* ctx.model.list({ types: [input.type ?? "chat"] })).data
                .filter(
                  (model) =>
                    provider === undefined ||
                    model.providerID.toLowerCase() === provider ||
                    names.get(model.providerID)?.toLowerCase() === provider,
                )
                .filter((model) => {
                  const text = `${model.providerID}/${model.id} ${model.name}`.toLowerCase()
                  return terms.every((term) => text.includes(term))
                })
                .toSorted(
                  (left, right) =>
                    Number(right.providerID === own) - Number(left.providerID === own) ||
                    left.providerID.localeCompare(right.providerID) ||
                    right.time.released - left.time.released,
                )
                // When browsing, hide older versions only: a family's same-day siblings, like free and paid offerings,
                // stay listed. A search lists every match, so a version the user names is never hidden.
                .filter((model, _, sorted) => {
                  if (input.all || terms.length > 0 || model.family === undefined) return true
                  const newest = sorted.find(
                    (other) => other.providerID === model.providerID && other.family === model.family,
                  )
                  return newest?.time.released === model.time.released
                })
              const page = matching.slice(offset, offset + limit)
              const providers = Array.from(new Set(page.map((model) => model.providerID))).map((id) => ({
                id,
                name: names.get(id) ?? id,
                models: page
                  .filter((model) => model.providerID === id)
                  .map((model) => ({
                    id: `${model.providerID}/${model.id}`,
                    name: model.name,
                    released: model.time.released,
                    variants: model.variants.map((variant) => variant.id),
                    cost: model.cost,
                    status: model.status,
                  })),
              }))
              return {
                output: {
                  providers,
                  total: matching.length,
                  next: offset + limit < matching.length ? offset + limit : null,
                },
              }
            }).pipe(Effect.mapError((error) => new ToolFailure({ message: "Unable to list models", error }))),
        })
      })
      .pipe(Effect.orDie)
  }),
}

// Worktree errors carry no model-facing message, and Git's own text suggests forcing removal.
function removeFailure(directory: string, error: unknown) {
  if (error instanceof Worktree.DirectoryUnavailableError)
    return `Unable to remove worktree ${directory}: the directory does not exist or is not a directory.`
  if (error instanceof Worktree.InvalidDirectoryError)
    return `Unable to remove ${directory}: it is not a worktree of this project. Use worktree_list to see the project's worktrees.`
  if (error instanceof Worktree.StrategyUnavailableError)
    return `Unable to remove worktree ${directory}: its worktree strategy ${error.strategy} is not available.`
  if ((error instanceof Git.WorktreeError || error instanceof Worktree.OperationError) && error.forceRequired)
    return `Unable to remove worktree ${directory}: it has modified or untracked files.`
  return `Unable to remove worktree ${directory}.`
}
