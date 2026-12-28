export * as ImageGenerateTool from "./image-generate.js"

import path from "path"
import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import type { Document, Entry } from "@opencode/schema/config"
import { ImageAspect, ImageResolution } from "@opencode/schema/generate"
import { Identifier } from "@opencode/schema/identifier"
import { Global } from "@opencode/util/global"
import { Duration, Effect, Result, Schema, Scope, Stream } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { toolFailure } from "../runtime.js"
import { Config } from "../../config.js"
import { ConfigEntryObserver } from "../../config/plugin/entry-observer.js"
import { Environment } from "../../environment/index.js"
import { FileAccess } from "../../file-access.js"
import { Flag } from "../../flag.js"
import { Generate } from "../../generate.js"
import { Job } from "../../job.js"
import { Mime } from "../../mime.js"
import { Model } from "../../model.js"
import { Permission } from "../../permission.js"
import { Session } from "../../session.js"
import { BackgroundResult } from "../../session/background-result.js"
import { SessionMessage } from "../../session/message.js"
import { SessionSchema } from "../../session/schema.js"
import { VideoGeneration } from "../../video-generation.js"
import { collectBoundedResponseBody } from "../http-body.js"
import { startedHint, waitOffered } from "../wait-guidance.js"

export const name = "generate_image"
export const MAX_INPUT_BYTES = 20 * 1024 * 1024
const DOWNLOAD_TIMEOUT = Duration.seconds(30)
const GENERATE_TIMEOUT = Duration.minutes(30)

/** The completion notice for a background image job, tagged with its job ID like `<background-result kind="shell" id=…>` notices. */
export function notice(input: { id: string; state: string; body: string }) {
  return BackgroundResult.render(`kind="image" id="${input.id}" state="${input.state}"`, input.body)
}
const INPUT_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"]
const EXTENSIONS: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/svg+xml": ".svg",
  "image/avif": ".avif",
  "image/heic": ".heic",
  "image/heif": ".heif",
  "image/bmp": ".bmp",
  "image/tiff": ".tiff",
}

const FORMAT_LIST = (() => {
  const unique = [...new Set(Object.values(EXTENSIONS))]
  return unique.length <= 1 ? (unique[0] ?? "") : `${unique.slice(0, -1).join(", ")} или ${unique[unique.length - 1]}`
})()

export const description = [
  "Создаёт новое изображение или редактирует существующие.",
  "Вызывайте только когда пользователь просит создать или отредактировать изображение. Если вы считаете изображение полезным, но пользователь его не просил, сначала спросите пользователя, а не создавайте его.",
  "Переданные изображения используются как источник для редактирования либо как референсы стиля и предмета.",
  "Один вызов создаёт одно изображение. Для нескольких изображений вызывайте инструмент по разу на изображение.",
  "Он работает в фоне: вызов запускает задачу и сразу возвращает управление, а вам автоматически сообщат, когда изображение сохранено, вместе с его путём. Никогда не опрашивайте, не ждите по таймеру и не проверяйте файл во время ожидания.",
  "Не повторяйте запрос, если пользователь не просит.",
].join("\n")

export const Input = Schema.Struct({
  prompt: Schema.String.check(Schema.isMinLength(1)).annotate({
    description:
      "Что создать или, для редактирования, что изменить. Будьте конкретны в предмете, стиле, композиции и тексте, который должен появиться на изображении.",
  }),
  images: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isMinLength(1))).check(Schema.isMinLength(1), Schema.isMaxLength(16)),
  ).annotate({
    description:
      "Изображения для редактирования или референсы стиля и предмета при создании нового изображения, по порядку (до 16). Локальные пути к файлам (относительно каталога сессии или абсолютные) либо http(s) URL.",
  }),
  aspect: Schema.optionalKey(Schema.String).annotate({
    description: 'Соотношение сторон в виде "ширина:высота", например "16:9" или "1:1".',
  }),
  resolution: Schema.optionalKey(Schema.String).annotate({
    description: 'Уровень размера вывода, например "1K", "2K" или "4K".',
  }),
  model: Schema.optionalKey(Schema.String).annotate({
    description:
      'НИКОГДА не задавайте это, если пользователь явно не просит конкретную модель изображений или вариант. Значение записывается как "providerID/modelID" или "providerID/modelID#variant", чтобы включить вариант. Не угадывайте ID: найдите модель инструментом models с type: "image", отфильтровав сначала по своему провайдеру.',
  }),
  path: Schema.optionalKey(Schema.String).annotate({
    description:
      "Куда сохранить изображение: относительно каталога сессии или абсолютный путь. Расширение заменяется реальным форматом изображения, существующие файлы перезаписываются. Следующие изображения того же запроса сохраняются рядом с суффиксами -1, -2, … перед расширением. По умолчанию создаётся новый файл во временном каталоге сессии.",
  }),
})

export const Output = Schema.String

export const Plugin = {
  id: "opencode.tool.image-generate",
  effect: Effect.fn("ImageGenerateTool.Plugin")(function* (ctx: Context) {
    const access = yield* FileAccess.Service
    const environment = yield* Environment.Service
    const generate = yield* Generate.Service
    const global = yield* Global.Service
    const http = yield* HttpClient.HttpClient
    const config = yield* Config.Service
    const jobs = yield* Job.Service
    const flags = yield* Flag.Service
    const scope = yield* Scope.Scope
    const sessions = yield* Session.Service
    const models = yield* Model.Service
    const permission = yield* Permission.Service

    const resolveModel = Effect.fn("ImageGenerateTool.resolveModel")(function* (
      input: string | undefined,
      sessionID: SessionSchema.ID,
      images: boolean,
    ) {
      const available = yield* models.available(["image"])
      if (!input) {
        // A configured default is a preference: when it can't serve this call, pick automatically and say so.
        const configured = configuredModel(yield* config.entries())
        const preferred = configured
          ? available.find((model) => model.providerID === configured.providerID && model.id === configured.model)
          : undefined
        const variantMissing =
          configured?.variant !== undefined &&
          preferred !== undefined &&
          !preferred.variants.some((variant) => variant.id === configured.variant)
        if (preferred && !variantMissing && (!images || acceptsImages(preferred)))
          return { model: preferred, variant: configured?.variant }
        const providerID = (yield* ctx.session.get({ sessionID })).model?.providerID
        const model = defaultModel(available, { providerID, images })
        if (!model)
          return yield* new ToolFailure({
            message: images
              ? "None of the available image models accept input images."
              : "No image model is available.",
          })
        if (!configured) return { model }
        const ref = `${configured.providerID}/${configured.model}${configured.variant ? `#${configured.variant}` : ""}`
        const reason = !preferred
          ? "isn't available"
          : variantMissing
            ? `has no variant "${configured.variant}"`
            : "doesn't accept input images"
        return { model, note: ` ${ref} ${reason}; used ${model.providerID}/${model.id}.` }
      }
      const ref = yield* Effect.try({
        try: () => Model.Ref.parse(input),
        catch: () =>
          new ToolFailure({
            message: `Invalid model "${input}". Use "providerID/modelID" or "providerID/modelID#variant".`,
          }),
      })
      const model = available.find((model) => model.providerID === ref.providerID && model.id === ref.id)
      if (model === undefined)
        return yield* new ToolFailure({
          message: `Model "${ref.providerID}/${ref.id}" is not an available image model. Use the models tool with type: "image" to see what is available.`,
        })
      if (ref.variant !== undefined && !model.variants.some((variant) => variant.id === ref.variant))
        return yield* new ToolFailure({
          message:
            model.variants.length === 0
              ? `Model "${ref.providerID}/${ref.id}" has no variants. Omit the variant.`
              : `Variant "${ref.variant}" is not available for "${ref.providerID}/${ref.id}". Available: ${model.variants.map((variant) => variant.id).join(", ")}.`,
        })
      if (images && !acceptsImages(model)) {
        const capable = available.filter(acceptsImages).slice(0, 3)
        return yield* new ToolFailure({
          message:
            capable.length === 0
              ? `Model "${ref.providerID}/${ref.id}" does not accept input images, and no available image model does.`
              : `Model "${ref.providerID}/${ref.id}" does not accept input images. Image models that do: ${capable.map((model) => `${model.providerID}/${model.id}`).join(", ")}.`,
        })
      }
      return { model, variant: ref.variant }
    })

    const readImage = Effect.fn("ImageGenerateTool.readImage")(function* (
      source: string,
      context: FileAccess.Invocation,
    ) {
      const loaded = /^https?:\/\//i.test(source)
        ? yield* Effect.gen(function* () {
            // Downloads follow the same rule as the webfetch tool, so denying web access also covers image URLs.
            yield* permission.assert({
              action: "webfetch",
              resources: [source],
              save: Permission.site(source),
              metadata: { url: source },
              ...Permission.invocation(context),
            })
            const bytes = yield* Effect.gen(function* () {
              const response = yield* http
                .execute(HttpClientRequest.get(source))
                .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk))
              return yield* collectBoundedResponseBody(
                response,
                MAX_INPUT_BYTES,
                () => new ToolFailure({ message: `${source} is larger than 20 MiB.` }),
              )
            }).pipe(
              Effect.timeoutOrElse({
                duration: DOWNLOAD_TIMEOUT,
                orElse: () => Effect.fail(new ToolFailure({ message: `Timed out downloading ${source}.` })),
              }),
              Effect.mapError(toolFailure(`Unable to download ${source}`)),
            )
            return { bytes, name: path.basename(source) }
          })
        : yield* Effect.gen(function* () {
            const target = yield* access.authorizeRead(source, context)
            const info = yield* target.environment.files
              .stat(target.absolute)
              .pipe(
                Effect.catchTag(
                  "Environment.NotFound",
                  () => new ToolFailure({ message: `File not found: ${source}` }),
                ),
              )
            if (info.size > MAX_INPUT_BYTES)
              return yield* new ToolFailure({ message: `${source} is larger than 20 MiB.` })
            return {
              bytes: (yield* target.environment.files.read(target.absolute)).bytes,
              name: target.environment.path.basename(target.absolute),
            }
          })
      const mime = Mime.detectMedia(loaded.bytes)
      if (!mime || !INPUT_TYPES.includes(mime))
        return yield* new ToolFailure({ message: `${source} is not a PNG, JPEG, WebP or GIF image.` })
      return { data: Buffer.from(loaded.bytes).toString("base64"), mime, name: loaded.name }
    })

    const notifyWhenDone = Effect.fn("ImageGenerateTool.notifyWhenDone")(
      function* (input: { sessionID: SessionSchema.ID; id: string; notificationID: SessionMessage.ID; file: string }) {
        const info = (yield* jobs.wait({ id: input.id })).info
        if (!info || info.status === "running") return
        // `wait` already returned this result inline, so its notice is skipped rather than sent again.
        if (!(yield* jobs.deliver(input.id))) {
          yield* jobs.completeBackground(input.notificationID)
          return
        }
        yield* sessions.synthetic({
          id: input.notificationID,
          sessionID: input.sessionID,
          description: "Image generation",
          text: notice({
            id: input.id,
            state: info.status,
            body:
              info.status === "completed"
                ? (info.output ?? "")
                : info.status === "error"
                  ? (info.error ?? `Запрос изображения для ${input.file} завершился ошибкой.`)
                  : `Запрос изображения для ${input.file} отменён.`,
          }),
          metadata: { source: name, jobID: input.id, state: info.status, path: input.file },
        })
        yield* jobs.completeBackground(input.notificationID)
      },
      Effect.forkIn(scope, { startImmediately: true }),
    )

    // On by default. `experimental.image_generate: false` is still honored for configs from when the tool was opt-in;
    // permissions are the supported way to turn it off. Internal plugins are not re-run on config changes, so reload the
    // tool transform instead.
    const loaded = yield* ConfigEntryObserver.observe(config, ctx.event, ctx.tool.reload(), imageGenerate)

    // Registered only while an image model is available, re-evaluated whenever the catalog changes.
    // Subscribing before the first read keeps a change in between from being missed.
    const wanted = models.available(["image"]).pipe(Effect.map((available) => available.length > 0))
    let enabled = false
    const refresh = wanted.pipe(
      Effect.flatMap((next) => {
        if (next === enabled) return Effect.void
        enabled = next
        return ctx.tool.reload()
      }),
    )
    yield* ctx.event.subscribe({ types: ["model.updated"] }).pipe(
      Stream.runForEach(() => refresh),
      Effect.forkScoped({ startImmediately: true }),
    )
    enabled = yield* wanted

    yield* ctx.tool
      .transform((editor) => {
        if (!enabled || imageGenerate(loaded.entries) === false) return
        editor.add({
          name,
          options: { codemode: { pinned: true } },
          description,
          input: Input,
          output: Output,
          execute: (input, context) =>
            Effect.gen(function* () {
              const resolved = yield* resolveModel(input.model, context.sessionID, input.images !== undefined)
              const model = resolved.model
              if (input.aspect !== undefined && !Schema.is(ImageAspect)(input.aspect))
                return yield* new ToolFailure({
                  message: `Invalid aspect "${input.aspect}". Use "width:height", such as "16:9" or "1:1".`,
                })
              const aspect = input.aspect
              const resolution =
                input.resolution !== undefined ? Schema.decodeUnknownSync(ImageResolution)(input.resolution) : undefined
              const variant = resolved.variant
              const ref = `${model.providerID}/${model.id}${variant ? `#${variant}` : ""}`
              const target = input.path ? yield* access.resolve({ path: input.path, kind: "file" }) : undefined
              // The extension the image is saved with follows its real format, whatever the requested path ends in.
              const stem = target
                ? target.absolute.slice(
                    0,
                    target.absolute.length - target.environment.path.extname(target.absolute).length,
                  )
                : path.join(global.tmp, "images", context.sessionID, `image_${Identifier.create(false)}`)
              const base = target ? FileAccess.parent(target) : undefined
              const stemProbe =
                target && base ? yield* access.resolve({ path: `${stem}.png`, base, kind: "file" }) : undefined
              const files = target?.environment.files ?? environment.files

              yield* permission.assert({
                action: name,
                resources: [ref],
                save: ["*"],
                metadata: { ...input, model: ref },
                ...Permission.invocation(context),
              })
              if (target && stemProbe) {
                yield* access.authorizeExternal([target, stemProbe], context)
                yield* permission.assert({
                  action: "edit",
                  resources: [target.resource],
                  save: [FileAccess.always(target)],
                  ...Permission.invocation(context),
                })
              }
              const images = input.images
                ? yield* Effect.forEach(input.images, (image) => readImage(image, context))
                : undefined

              // Everything that needs the user or can fail fast happened above; the paid call runs as a background job.
              const run = Effect.gen(function* () {
                const result = yield* generate
                  .image({
                    model: Model.Ref.make({
                      providerID: model.providerID,
                      id: model.id,
                      ...(variant ? { variant } : {}),
                    }),
                    prompt: input.prompt,
                    n: 1,
                    ...(images ? { images } : {}),
                    ...(aspect ? { aspect } : {}),
                    ...(resolution ? { resolution } : {}),
                  })
                  .pipe(
                    Effect.timeoutOrElse({
                      duration: GENERATE_TIMEOUT,
                      orElse: () => Effect.fail(new Error("Image generation timed out after 30 minutes.")),
                    }),
                  )
                if (result.images.length === 0) return yield* Effect.fail(new Error(`${ref} returned no image.`))
                const outputs = result.images.map((image, index) => {
                  const bytes = Buffer.from(image.data, "base64")
                  const detected = Mime.detectMedia(bytes)
                  const declared = image.mime ? Mime.essence(image.mime) : undefined
                  const ext =
                    (detected ? EXTENSIONS[detected] : undefined) ??
                    (declared ? EXTENSIONS[declared] : undefined) ??
                    ".png"
                  return {
                    bytes,
                    file: VideoGeneration.videoPath(stem + ext, index),
                  }
                })
                const save = Effect.fnUntraced(function* (file: string, bytes: Uint8Array) {
                  // The edit prompt covered the requested path. Re-check deny rules before writing once the background
                  // call finishes, and ask before replacing a different existing file.
                  const saved = target
                    ? yield* Effect.gen(function* () {
                        const changed = file !== target.absolute
                        const actual =
                          changed && base ? yield* access.resolve({ path: file, base, kind: "file" }) : target
                        if (actual.externalDirectory) {
                          yield* permission.assertNotDenied({
                            action: "external_directory",
                            resources: [actual.externalDirectory.resource],
                            ...Permission.invocation(context),
                          })
                        }
                        const replaces =
                          changed &&
                          (yield* files.stat(actual.absolute).pipe(
                            Effect.as(true),
                            Effect.catchTag("Environment.NotFound", () => Effect.succeed(false)),
                          ))
                        const request = {
                          action: "edit",
                          resources: [actual.resource],
                          ...Permission.invocation(context),
                        }
                        yield* replaces
                          ? permission.assert({ ...request, save: [FileAccess.always(actual)] })
                          : permission.assertNotDenied(request)
                        return actual.absolute
                      })
                    : file
                  yield* files.write(saved, bytes)
                  return saved
                })
                // The first image failing fails the request; a later one stops saving and keeps what was saved.
                const written = [yield* save(outputs[0]!.file, outputs[0]!.bytes)]
                let failed: { file: string; reason: string } | undefined
                for (const output of outputs.slice(1)) {
                  const saved = yield* Effect.result(save(output.file, output.bytes))
                  if (Result.isFailure(saved)) {
                    const error = saved.failure
                    // A file error keeps its reason in its cause.
                    const cause = error instanceof Environment.Failed ? error.cause : error
                    failed = { file: output.file, reason: cause instanceof Error ? cause.message : String(cause) }
                    break
                  }
                  written.push(saved.success)
                }
                return [
                  failed
                    ? `Сохранено ${written.length} из ${outputs.length} изображений: ${written.join(", ")} (${ref}); остановлено на ${failed.file}: ${failed.reason}.`
                    : written.length === 1
                      ? `Запрос изображения завершён. Сохранено изображение: ${written[0]} (${ref}).`
                      : `Запрос изображения завершён. Сохранено ${written.length} изображений: ${written.join(", ")} (${ref}).`,
                  ...(result.warnings ?? []).map((warning) => `Примечание: ${warning}.`),
                  failed
                    ? `Используйте инструмент read для сохранённого ${written.length === 1 ? "пути, чтобы просмотреть изображение" : "путей, чтобы просмотреть изображения"}.`
                    : written.length === 1
                      ? "Используйте инструмент read по этому пути, чтобы просмотреть изображение."
                      : "Используйте инструмент read по этим путям, чтобы просмотреть изображения.",
                ].join("\n")
              }).pipe(
                // The job keeps this text, so a restart can still deliver the outcome.
                Effect.mapError((error) => new Error(`Запрос изображения для ${stem} завершился ошибкой: ${error.message}`)),
              )
              const id = `image_${Identifier.create(false)}`
              const notificationID = SessionMessage.ID.create()
              yield* jobs.start({
                id,
                notificationID,
                type: name,
                title: input.prompt,
                metadata: { sessionID: context.sessionID, path: stem, model: ref },
                recovery: { kind: "image", sessionID: context.sessionID, path: stem, model: ref },
                background: true,
                run,
              })
              yield* notifyWhenDone({ sessionID: context.sessionID, id, notificationID, file: stem })
              return {
                output: [
                  `Задача изображения ${id} запущена в фоне с ${ref}. Оно будет сохранено как ${stem} с расширением реального формата (${FORMAT_LIST}); уведомление укажет точный путь.${resolved.note ?? ""}`,
                  "Вам автоматически сообщат, когда задача завершится или завершится ошибкой.",
                  "НЕ спите, не опрашивайте, не проверяйте существование файла и не запрашивайте то же изображение повторно, пока задача выполняется.",
                  startedHint(waitOffered(flags)),
                ].join("\n"),
                metadata: { path: stem, model: ref, jobID: id },
              }
            }).pipe(Effect.mapError(toolFailure("Unable to generate image"))),
        })
      })
      .pipe(Effect.orDie)
  }),
}

/** The newest image model from the session's provider, otherwise the newest available one. */
export function defaultModel(
  available: readonly Model.Info[],
  input: { readonly providerID?: string; readonly images: boolean },
) {
  const candidates = input.images ? available.filter(acceptsImages) : available
  return candidates.find((model) => model.providerID === input.providerID) ?? candidates[0]
}

// Read per field so a later config that sets other experimental options doesn't hide this one.
function imageGenerate(entries: readonly Entry[]) {
  return entries.findLast(
    (entry): entry is Document => entry.type === "document" && entry.info.experimental?.image_generate !== undefined,
  )?.info.experimental?.image_generate
}

function configuredModel(entries: readonly Entry[]) {
  const value = imageGenerate(entries)
  return typeof value === "object" ? value.model : undefined
}

function acceptsImages(model: Model.Info) {
  return model.capabilities.input.some((item) => item.startsWith("image"))
}
