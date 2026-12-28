/**
 * Model-facing file-write leaf. Relative paths resolve within the active
 * Location. Absolute paths inside that Location are accepted, while explicit
 * absolute external paths retain mutation capability through a separate
 * external_directory approval before edit approval.
 */
export * as WriteTool from "./write.js"

import type { Context } from "@opencode/plugin/effect/plugin"
import { ToolFailure } from "@opencode/ai/effect"
import { Effect, Schema } from "effect"
import { FileWrite } from "../../file-write.js"
import { Flag } from "../../flag.js"

export const name = "write"

// TODO: Revisit whether model-facing mutation schemas should prefer absolute `filePath` naming for trained-in compatibility after evaluating model behavior.
export const Input = Schema.Struct({
  path: Schema.String.annotate({
    description: "Путь к файлу для записи",
  }),
  content: Schema.String.annotate({ description: "Содержимое для записи в файл" }),
})

export const Output = Schema.String
export type Output = typeof Output.Type

/** Deferred write UX integrations remain visible at the model-facing seam. */
// TODO: Publish watcher/file-edit events after watcher integration exists.
// TODO: Add snapshots / undo after design exists.
// TODO: Add LSP notification and diagnostics after LSP runtime exists.

export const Plugin = {
  id: "opencode.tool.write",
  effect: Effect.fn("WriteTool.Plugin")(function* (ctx: Context) {
    const fileWrite = yield* FileWrite.Service
    const flags = yield* Flag.Service

    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          options: flags.current().full_codemode.enabled
            ? {
                codemode: {
                  pinned: true,
                  description:
                    "Создаёт новый файл или перезаписывает существующий на локальной файловой системе, автоматически создавая отсутствующие родительские каталоги. Для частичных изменений существующих файлов предпочитайте `edit`.",
                },
                permission: "edit",
              }
            : { codemode: false, permission: "edit" },
          description:
            "Записывает файл на локальную файловую систему, перезаписывая существующий.\n\nОтсутствующие родительские каталоги создаются автоматически.\n\nИспользуйте этот инструмент для создания новых файлов или перезаписи существующих. Для частичных изменений используйте инструмент edit.",
          input: Input,
          output: Output,
          execute: (input, context) =>
            fileWrite.write(input, context).pipe(
              Effect.map((written) => ({
                output: `${written.existed ? "Wrote" : "Created"} file successfully: ${written.resource}`,
              })),
              Effect.mapError((error) => new ToolFailure({ message: `Unable to write ${input.path}`, error })),
            ),
        }),
      )
      .pipe(Effect.orDie)
  }),
}
