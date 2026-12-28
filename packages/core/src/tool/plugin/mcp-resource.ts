export * as McpResourceTools from "./mcp-resource.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect, Schema } from "effect"
import { Mcp } from "../../mcp/index.js"
import { Permission } from "../../permission.js"
import { Mime } from "../../mime.js"
import { Skill } from "../../skill.js"
import { ReadToolFileSystem } from "../read-filesystem.js"

export const Plugin = {
  id: "opencode.tools.mcp-resources",
  effect: Effect.fn("McpResourceTools.Plugin")(function* (ctx: Context) {
    const mcp = yield* Mcp.Service
    const permission = yield* Permission.Service
    const skills = yield* Skill.Service

    yield* ctx.tool
      .transform((editor) => {
        editor.add({
          name: "list_mcp_resources",
          options: { namespace: "opencode", codemode: { idempotent: true } },
          description:
            "Перечисляет документы, записи и другие данные, предоставляемые MCP-серверами. Используйте, когда пользователь ссылается на что-то не являющееся локальным файлом, например URI с нестандартной схемой, затем загрузите совпадение через read_mcp_resource. Каждая запись указывает сервер для чтения. Шаблоны — ресурсы, адресуемые параметром вроде ID записи; подставьте значения в заполнители uriTemplate перед чтением.",
          input: Schema.Struct({
            server: Schema.optionalKey(
              Schema.String.annotate({ description: "Имя MCP-сервера как в конфигурации. Опустите, чтобы перечислить все серверы." }),
            ),
          }),
          output: Schema.Struct({
            resources: Schema.Array(Mcp.Resource),
            templates: Schema.Array(Mcp.ResourceTemplate),
          }),
          execute: (input, context) =>
            Effect.gen(function* () {
              // Listing every server checks each server name so per-server rules still apply.
              const servers =
                input.server === undefined ? (yield* mcp.servers()).map((server) => server.name) : [input.server]
              yield* permission.assert({
                action: "opencode_list_mcp_resources",
                resources: servers,
                save: servers,
                metadata: {},
                ...Permission.invocation(context),
              })
              const catalog =
                input.server === undefined ? yield* mcp.resourceCatalog() : yield* mcp.resources({ server: input.server })
              // MCP App views (`ui://`) are UI for the client to render, not content for the model.
              return {
                output: {
                  resources: catalog.resources.filter((resource) => !resource.uri.startsWith("ui://")),
                  templates: catalog.templates.filter((template) => !template.uriTemplate.startsWith("ui://")),
                },
              }
            }).pipe(Effect.mapError((error) => new ToolFailure({ message: error.message, error }))),
        })
        editor.add({
          name: "read_mcp_resource",
          options: { namespace: "opencode", codemode: { idempotent: true } },
          description:
            "Читает один MCP-ресурс по серверу и URI. Не для локальных файлов. Всегда возвращает полное содержимое, а не срез или фильтрацию; слишком большой вывод усекается автоматически, а полное содержимое сохраняется в файл, который вы можете прочитать. Изображения и PDF показываются вам напрямую.",
          input: Schema.Struct({
            server: Schema.String.annotate({
              description: "Поле server обнаруженного ресурса.",
            }),
            uri: Schema.String.annotate({
              description: "Точный URI ресурса из обнаружения, раскрытого uriTemplate или указанный пользователем.",
            }),
          }),
          output: Mcp.ResourceContent,
          execute: (input, context) =>
            Effect.gen(function* () {
              // A skill's `skill://<id>/<file>` path isn't the server's resource URI, so point the model at `read`.
              const address = Skill.parseAddress(input.uri)
              const skill = address && (yield* skills.get(address.id))
              if (skill && Skill.locate(skill)._tag === "virtual")
                return yield* new ToolFailure({
                  message: `${input.uri} is a file of skill ${skill.id}, not an MCP resource. Read it with the read tool at that exact path.`,
                })
              yield* permission.assert({
                action: "opencode_read_mcp_resource",
                resources: [`${input.server}:${input.uri}`],
                save: [`${input.server}:*`],
                metadata: { server: input.server, uri: input.uri },
                ...Permission.invocation(context),
              })
              const resource = yield* mcp.readResource(input)
              if (!resource)
                return yield* new ToolFailure({
                  message: `MCP server "${input.server}" is not connected or does not expose resources`,
                })
              const content = resource.contents.flatMap((part) => {
                if (part.type === "text")
                  return [{ type: "text" as const, text: `[Resource ${part.uri}]\n${part.text}` }]
                if (part.mimeType === undefined) return []
                const mime = Mime.essence(part.mimeType)
                return ReadToolFileSystem.MEDIA_MIMES.has(mime)
                  ? [
                      { type: "text" as const, text: `[Resource ${part.uri} (${mime})]` },
                      { type: "file" as const, uri: `data:${mime};base64,${part.blob}`, mime },
                    ]
                  : []
              })
              return {
                // A part's `_meta` is for MCP App hosts, such as a view's CSP, not for the model.
                output: { ...resource, contents: resource.contents.map(({ _meta: _, ...part }) => part) },
                // Without media the model reads the stringified output; with it, it reads only `content`, so the text
                // parts have to come along.
                content: content.some((part) => part.type === "file") ? content : [],
              }
            }).pipe(
              Effect.mapError((error) =>
                error instanceof ToolFailure
                  ? error
                  : new ToolFailure({
                      message: `Unable to read MCP resource ${input.server}:${input.uri}: ${error.message}`,
                      error,
                    }),
              ),
            ),
        })
      })
      .pipe(Effect.orDie)
  }),
}
