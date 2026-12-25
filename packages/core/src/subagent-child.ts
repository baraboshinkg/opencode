export * as SubagentChild from "./subagent-child.js"

import { Automation } from "@opencode/schema/automation"
import { isRecord } from "@opencode/util/record"
import { eq } from "drizzle-orm"
import { Effect } from "effect"
import type { Database } from "./database/database.js"
import { SessionSchema } from "./session/schema.js"
import { SessionTable } from "./session/sql.js"

// Experimental storage inside session_v2.metadata so admission stays internal with zero DB migration.
// Like SessionCwdStore it is stripped from public Session.Info.metadata and preserved across MetadataUpdated.
const metadataKey = "$opencode_experimental_subagentChild"
export const METADATA_KEY = metadataKey
// Non-enumerable symbol carrying the stored marker on internal Session.Info objects without changing public fields.
const markerSymbol = Symbol.for("opencode.subagentChild.marker")

export interface Marker {
  readonly childID: SessionSchema.ID
  readonly parentID: SessionSchema.ID
  readonly admitted: boolean
}

type SessionIdentity = {
  readonly id: SessionSchema.ID
  readonly parentID?: SessionSchema.ID
  readonly metadata?: Readonly<Record<string, unknown>>
}

function parseMarker(value: unknown): Marker | undefined {
  if (!isRecord(value)) return undefined
  if (typeof value.childID !== "string" || typeof value.parentID !== "string" || typeof value.admitted !== "boolean")
    return undefined
  return {
    childID: SessionSchema.ID.make(value.childID),
    parentID: SessionSchema.ID.make(value.parentID),
    admitted: value.admitted,
  }
}

/** Strips the internal admission key from metadata and reads its stored marker. */
export function readStored(metadata: SessionSchema.Metadata | null | undefined): {
  readonly marker: Marker | undefined
  readonly metadata: SessionSchema.Metadata | undefined
} {
  if (!metadata) return { marker: undefined, metadata: undefined }
  if (!Object.hasOwn(metadata, metadataKey)) return { marker: undefined, metadata }
  const marker = parseMarker(metadata[metadataKey])
  const rest = Object.fromEntries(Object.entries(metadata).filter(([key]) => key !== metadataKey))
  return { marker, metadata: Object.keys(rest).length > 0 ? rest : undefined }
}

/** Stores metadata with the internal admission marker while preserving unrelated annotations. */
export function writeStored(
  metadata: SessionSchema.Metadata | null | undefined,
  marker: Marker | undefined,
): SessionSchema.Metadata | null {
  if (!marker && (!metadata || !Object.hasOwn(metadata, metadataKey))) return metadata ?? null
  const clean = Object.fromEntries(Object.entries(metadata ?? {}).filter(([key]) => key !== metadataKey))
  const next = marker
    ? { ...clean, [metadataKey]: { childID: marker.childID, parentID: marker.parentID, admitted: marker.admitted } }
    : clean
  return Object.keys(next).length > 0 ? next : null
}

/**
 * Attaches the stored marker to an internal Session.Info object. The symbol is non-enumerable and ignored by
 * public serialization, so Session.Info.metadata keeps only caller annotations.
 */
export function attachMarker<T extends object>(session: T, marker: Marker | undefined): T {
  if (marker !== undefined) Object.defineProperty(session, markerSymbol, { value: marker, configurable: true })
  return session
}

function attachedMarker(session: SessionIdentity): unknown {
  return (session as SessionIdentity & { [key: symbol]: unknown })[markerSymbol]
}

/**
 * Reads a session's own durable admission marker. A marker inherited from a parent does not match the child's id
 * and parent, so it is ignored. The marker attached by Session.Info.fromRow wins over any raw metadata key.
 */
export function sessionMarker(session: SessionIdentity): Marker | undefined {
  if (session.parentID === undefined) return undefined
  const candidates = [parseMarker(attachedMarker(session)), parseMarker(session.metadata?.[metadataKey])]
  return candidates.find((entry) => entry?.childID === session.id && entry.parentID === session.parentID)
}

/** Metadata carrying the durable admission marker, used by fixtures and trusted pre-projection seeding. */
export function admissionMetadata(
  sessionID: SessionSchema.ID,
  parentID: SessionSchema.ID,
  admitted: boolean,
  metadata: SessionSchema.Metadata | undefined,
): SessionSchema.Metadata {
  return writeStored(metadata, { childID: sessionID, parentID, admitted }) ?? {}
}

export const readMarker = Effect.fn("SubagentChild.readMarker")(function* (
  db: Database.Interface["db"],
  sessionID: SessionSchema.ID,
) {
  const row = yield* db
    .select({ metadata: SessionTable.metadata })
    .from(SessionTable)
    .where(eq(SessionTable.id, sessionID))
    .get()
    .pipe(Effect.orDie)
  return readStored(row?.metadata).marker
})

export const writeMarker = Effect.fn("SubagentChild.writeMarker")(function* (
  db: Database.Interface["db"],
  sessionID: SessionSchema.ID,
  marker: Marker,
) {
  const row = yield* db
    .select({ metadata: SessionTable.metadata })
    .from(SessionTable)
    .where(eq(SessionTable.id, sessionID))
    .get()
    .pipe(Effect.orDie)
  if (!row) return
  yield* db
    .update(SessionTable)
    .set({ metadata: writeStored(row.metadata, marker) })
    .where(eq(SessionTable.id, sessionID))
    .run()
    .pipe(Effect.orDie)
})

/**
 * Whether a direct child belongs in its parent's shared subagent pool. An explicit durable marker decides:
 * admitted subagent/command children count (including automation runs continued through the subagent tool),
 * explicitly non-admitted linked API/plugin children and automation-created children never count. Unmarked
 * non-automation parented rows are legacy admitted children from before the durable marker existed.
 */
export function slotEligible(session: SessionIdentity): boolean {
  if (session.parentID === undefined) return false
  const marker = sessionMarker(session)
  if (marker !== undefined) return marker.admitted
  if (Automation.isRunSession(session.id)) return false
  return true
}
