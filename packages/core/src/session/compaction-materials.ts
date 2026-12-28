export * as SessionCompactionMaterials from "./compaction-materials.js"

import { Buffer } from "node:buffer"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { and, asc, eq, inArray } from "drizzle-orm"
import { Effect } from "effect"
import type { Attachment } from "@opencode/schema/prompt"
import type { Database } from "../database/database.js"
import { SessionHistory } from "./history.js"
import { SessionMessage } from "./message.js"
import type { SessionSchema } from "./schema.js"
import { SessionMessageTable } from "./sql.js"

export const KEY = "compactionHistoryContext"
const MAX_ORIGINAL_ENTRIES = 32
const MAX_MATERIAL_ENTRIES = 32
const MAX_ORIGINAL_BYTES = 4096
const MAX_MATERIAL_BYTES = 4096
const MAX_URLS_PER_MESSAGE = 8
const MAX_FILES_PER_MESSAGE = 8
const MAX_DOCUMENTS = 4
const MAX_READ_RANGES = 4
const MAX_LABEL_LENGTH = 512

export interface OriginalFileRef {
  readonly name?: string
  readonly mime: string
  readonly ref?: string
  readonly uri?: string
  readonly path?: string
}

export interface OriginalRef {
  readonly kind: "user message"
  readonly messageID: string
  readonly text?: string
  readonly textBytes?: number
  readonly urls?: ReadonlyArray<string>
  readonly files?: ReadonlyArray<OriginalFileRef>
}

export interface ReadRangeRef {
  readonly from: number
  readonly to: number
  readonly endOfFile: boolean
  readonly messageID: string
  readonly toolID: string
}

export interface MaterialRef {
  readonly kind: "image read" | "document read"
  readonly messageID: string
  readonly toolID: string
  readonly path?: string
  readonly mime?: string
  readonly ref?: string
  readonly ranges?: ReadonlyArray<ReadRangeRef>
}

export interface HistoryContext {
  readonly originals?: ReadonlyArray<OriginalRef>
  readonly materials?: ReadonlyArray<MaterialRef>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
const isString = (value: unknown): value is string => typeof value === "string"
const nonNegativeInteger = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined
const positiveInteger = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 1 ? value : undefined

const isFileRef = (value: unknown): value is OriginalFileRef =>
  isRecord(value) &&
  isString(value.mime) &&
  (value.name === undefined || isString(value.name)) &&
  (value.ref === undefined || isString(value.ref)) &&
  (value.uri === undefined || isString(value.uri)) &&
  (value.path === undefined || isString(value.path))

const isReadRange = (value: unknown): value is ReadRangeRef =>
  isRecord(value) &&
  positiveInteger(value.from) !== undefined &&
  positiveInteger(value.to) !== undefined &&
  typeof value.endOfFile === "boolean" &&
  isString(value.messageID) &&
  isString(value.toolID)

const isOriginal = (value: unknown): value is OriginalRef =>
  isRecord(value) &&
  value.kind === "user message" &&
  isString(value.messageID) &&
  (value.text === undefined || isString(value.text)) &&
  (value.textBytes === undefined || nonNegativeInteger(value.textBytes) !== undefined) &&
  (value.urls === undefined || (Array.isArray(value.urls) && value.urls.every(isString))) &&
  (value.files === undefined || (Array.isArray(value.files) && value.files.every(isFileRef)))

const isMaterial = (value: unknown): value is MaterialRef =>
  isRecord(value) &&
  (value.kind === "image read" || value.kind === "document read") &&
  isString(value.messageID) &&
  isString(value.toolID) &&
  (value.path === undefined || isString(value.path)) &&
  (value.mime === undefined || isString(value.mime)) &&
  (value.ref === undefined || isString(value.ref)) &&
  (value.ranges === undefined || (Array.isArray(value.ranges) && value.ranges.every(isReadRange)))

const parseContext = (value: unknown): HistoryContext | undefined => {
  if (!isRecord(value)) return undefined
  const originals = Array.isArray(value.originals) ? value.originals.filter(isOriginal) : []
  const materials = Array.isArray(value.materials) ? value.materials.filter(isMaterial) : []
  if (originals.length === 0 && materials.length === 0) return undefined
  return {
    ...(originals.length === 0 ? {} : { originals }),
    ...(materials.length === 0 ? {} : { materials }),
  }
}

/** Reads the snapshot stored on a completed checkpoint message, ignoring malformed metadata. */
export const read = (metadata: Record<string, unknown> | undefined): HistoryContext | undefined =>
  parseContext(metadata?.[KEY])

const extractUrls = (text: string) => {
  const found: string[] = []
  const seen = new Set<string>()
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'`]+/gi)) {
    const url = match[0]
    if (url.length > MAX_LABEL_LENGTH * 4 || seen.has(url)) continue
    seen.add(url)
    found.push(url)
    if (found.length >= MAX_URLS_PER_MESSAGE) break
  }
  return found
}

const attachmentPath = (directory: string, uri: string | undefined) => {
  if (uri === undefined || uri.length > MAX_LABEL_LENGTH * 8 || !URL.canParse(uri)) return undefined
  const parsed = new URL(uri)
  if (parsed.protocol !== "file:" || parsed.host) return undefined
  parsed.search = ""
  parsed.hash = ""
  let local: string
  try {
    local = fileURLToPath(parsed)
  } catch {
    return undefined
  }
  const relative = path.relative(directory, local)
  if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative))
    return undefined
  return relative.split(path.sep).join("/")
}

const fileEntries = (directory: string, files: ReadonlyArray<Attachment> | undefined) => {
  const entries: OriginalFileRef[] = []
  const seen = new Set<string>()
  for (const file of files ?? []) {
    const name = file.name !== undefined && file.name.length <= MAX_LABEL_LENGTH ? path.basename(file.name) : undefined
    const ref = "uri" in file && file.uri.startsWith("media:") ? file.uri : undefined
    const sourceURI = file.source?.type === "uri" ? file.source.uri : undefined
    const uri = sourceURI === undefined || sourceURI.length > MAX_LABEL_LENGTH * 8 ? undefined : sourceURI
    const local = attachmentPath(directory, sourceURI)
    const key = JSON.stringify([name ?? null, file.mime, ref ?? null, uri ?? null, local ?? null])
    if (seen.has(key)) continue
    seen.add(key)
    entries.push({
      ...(name === undefined ? {} : { name }),
      mime: file.mime,
      ...(ref === undefined ? {} : { ref }),
      ...(uri === undefined || uri.startsWith("data:") ? {} : { uri }),
      ...(local === undefined ? {} : { path: local }),
    })
    if (entries.length >= MAX_FILES_PER_MESSAGE) break
  }
  return entries
}

const entryBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value))

const usedBytes = (entries: ReadonlyArray<unknown>) =>
  entries.length === 0 ? 2 : Buffer.byteLength(JSON.stringify(entries))

const addOriginal = (entries: OriginalRef[], entry: OriginalRef) => {
  if (entries.length >= MAX_ORIGINAL_ENTRIES) return
  if (entries.some((item) => item.messageID === entry.messageID)) return
  const size = entryBytes(entry) + (entries.length === 0 ? 0 : 1)
  if (usedBytes(entries) + size > MAX_ORIGINAL_BYTES) return
  entries.push(entry)
}

const addMaterial = (entries: MaterialRef[], entry: MaterialRef) => {
  if (entries.length >= MAX_MATERIAL_ENTRIES) return
  const key = JSON.stringify(entry)
  if (entries.some((item) => JSON.stringify(item) === key)) return
  if (usedBytes(entries) + entryBytes(entry) + (entries.length === 0 ? 0 : 1) > MAX_MATERIAL_BYTES) return
  entries.push(entry)
}

const parseReadLines = (text: string) => {
  const header = /^Read file ([^\n]+?), lines (\d+)-(\d+)/m.exec(text)
  if (!header) return undefined
  const from = Number.parseInt(header[2]!, 10)
  const to = Number.parseInt(header[3]!, 10)
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || to < from) return undefined
  const truncated =
    text.includes("[Output truncated. Continue reading with offset:") ||
    /\[line \d+ is .*?; only its first .* shown below\]/.test(text)
  return { path: header[1]!, from, to, endOfFile: !truncated }
}

const toolContent = (state: SessionMessage.ToolStateCompleted | SessionMessage.ToolStateError) => {
  const content = state.content ?? []
  const text = content.flatMap((item) => (item.type === "text" ? [item.text] : [])).join("\n")
  const media = content.flatMap((item) =>
    item.type === "file" && item.mime.startsWith("image/")
      ? [{ mime: item.mime, ref: item.uri.startsWith("media:") ? item.uri : undefined }]
      : [],
  )
  return { text, media }
}

const normalizeReadPath = (directory: string, value: string | undefined) => {
  if (value === undefined || value.length > MAX_LABEL_LENGTH) return undefined
  if (!path.isAbsolute(value)) return value
  const relative = path.relative(directory, value)
  if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative))
    return path.normalize(value)
  return relative.split(path.sep).join("/")
}

const localToolPath = (directory: string, text: string) => {
  const match = /^Read (?:file|directory) ([^\n]+?),?/m.exec(text)
  return match ? normalizeReadPath(directory, match[1]) : undefined
}

const localImagePath = (directory: string, text: string) => {
  const match = /^Image read successfully: ([^\n]+?) \[[^\]]+\]/m.exec(text)
  return match ? normalizeReadPath(directory, match[1]) : undefined
}

const collectMaterials = (
  directory: string,
  messages: ReadonlyArray<SessionMessage.MediaInfo>,
  entries: MaterialRef[],
) => {
  for (const message of messages) {
    if (message.type !== "assistant") continue
    for (const part of message.content) {
      if (part.type !== "tool" || part.name !== "read" || part.executed === true) continue
      if (part.state.status !== "completed" && part.state.status !== "error") continue
      const state = part.state
      const inputPath = typeof state.input.path === "string" ? state.input.path : undefined
      const output = toolContent(state)
      const toolPath =
        normalizeReadPath(directory, inputPath) ?? localToolPath(directory, output.text) ?? localImagePath(directory, output.text)
      for (const media of output.media) {
        addMaterial(entries, {
          kind: "image read",
          messageID: message.id,
          toolID: part.id,
          ...(toolPath === undefined ? {} : { path: toolPath }),
          mime: media.mime,
          ...(media.ref === undefined ? {} : { ref: media.ref }),
        })
      }
      if (state.status !== "completed" || output.text === "") continue
      const parsed = parseReadLines(output.text)
      if (!parsed) continue
      const docPath = toolPath ?? parsed.path
      const existing = entries.find(
        (item): item is MaterialRef & { readonly ranges: ReadonlyArray<ReadRangeRef> } =>
          item.kind === "document read" && item.path === docPath && item.ranges !== undefined,
      )
      const range: ReadRangeRef = {
        from: parsed.from,
        to: parsed.to,
        endOfFile: parsed.endOfFile,
        messageID: message.id,
        toolID: part.id,
      }
      if (existing) {
        if (existing.ranges.some((item) => item.from === range.from && item.to === range.to)) continue
        if (existing.ranges.length >= MAX_READ_RANGES) continue
        if (usedBytes(entries) + entryBytes(range) > MAX_MATERIAL_BYTES) continue
        const ranges = [...existing.ranges, range]
        entries[entries.indexOf(existing)] = { ...existing, ranges }
        continue
      }
      const documents = entries.filter((item) => item.kind === "document read").length
      if (documents >= MAX_DOCUMENTS) continue
      addMaterial(entries, {
        kind: "document read",
        messageID: message.id,
        toolID: part.id,
        path: docPath,
        ranges: [range],
      })
    }
  }
}

const decodeRefs = (
  db: Database.Interface["db"],
  sessionID: SessionSchema.ID,
  messages: ReadonlyArray<SessionMessage.Info>,
) =>
  Effect.gen(function* () {
    const ids = messages.flatMap((message) =>
      message.type === "user" || message.type === "assistant" ? [message.id] : [],
    )
    if (ids.length === 0) return []
    const rows = yield* db
      .select()
      .from(SessionMessageTable)
      .where(and(eq(SessionMessageTable.session_id, sessionID), inArray(SessionMessageTable.id, ids)))
      .orderBy(asc(SessionMessageTable.seq))
      .all()
      .pipe(Effect.orDie)
    if (rows.length === 0) return []
    return yield* SessionHistory.decodeMessageRowsWithRefs(db, rows)
  })

export const snapshot = Effect.fn("SessionCompactionMaterials.snapshot")(function* (
  db: Database.Interface["db"],
  sessionID: SessionSchema.ID,
  directory: string,
  messages: ReadonlyArray<SessionMessage.Info>,
) {
  const previous = messages.find(
    (message): message is SessionMessage.CompactionCompleted =>
      message.type === "compaction" && message.status === "completed",
  )
  const old = read(previous?.metadata)
  const originals: OriginalRef[] = [...(old?.originals ?? [])]
  const materials: MaterialRef[] = [...(old?.materials ?? [])]
  const decoded = yield* decodeRefs(db, sessionID, messages).pipe(Effect.orElseSucceed(() => []))
  for (const message of decoded) {
    if (message.type !== "user") continue
    const text = message.text
    const urls = extractUrls(text)
    const files = fileEntries(directory, message.files)
    addOriginal(originals, {
      kind: "user message",
      messageID: message.id,
      textBytes: Buffer.byteLength(text),
      ...(urls.length === 0 ? {} : { urls }),
      ...(files.length === 0 ? {} : { files }),
    })
  }
  collectMaterials(directory, decoded, materials)
  if (originals.length === 0 && materials.length === 0) return undefined
  return {
    ...(originals.length === 0 ? {} : { originals }),
    ...(materials.length === 0 ? {} : { materials }),
  }
})

/** Deterministic bounded block included in requests from a completed checkpoint on. */
export const format = (metadata: unknown, importantOnly = false): string | undefined => {
  const value =
    (isRecord(metadata) ? parseContext(metadata[KEY]) : undefined) ??
    parseContext(metadata)
  if (!value) return undefined
  const important =
    (value.materials?.length ?? 0) > 0 ||
    value.originals?.some((entry) => (entry.urls?.length ?? 0) > 0 || (entry.files?.length ?? 0) > 0) === true
  if (importantOnly && !important) return undefined
  return [
    "<compaction-materials>",
    "Ссылки на оригинальные пользовательские сообщения, URL, вложения и материалы сессии. Получайте их через историю и blob-хранилище этой сессии; оригиналы остаются неизменными.",
    ...(value.originals === undefined ? [] : ["originals:", JSON.stringify(value.originals)]),
    ...(value.materials === undefined ? [] : ["materials:", JSON.stringify(value.materials)]),
    "</compaction-materials>",
  ].join("\n")
}
