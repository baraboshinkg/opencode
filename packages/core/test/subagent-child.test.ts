import { describe, expect, test } from "bun:test"
import { SessionID } from "@opencode/schema/session-id"
import { SubagentChild } from "@opencode/core/subagent-child"

const id = (value: string) => SessionID.make(value)

describe("SubagentChild durable admission marker", () => {
  const parent = id("ses_child_marker_parent")
  const child = id("ses_child_marker_child")

  test("reads only a marker whose child and parent match the session", () => {
    const admitted = SubagentChild.admissionMetadata(child, parent, true, undefined)
    expect(SubagentChild.sessionMarker({ id: child, parentID: parent, metadata: admitted })).toEqual({
      childID: child,
      parentID: parent,
      admitted: true,
    })
    // A marker inherited from the parent names the parent's id, so it never matches the child.
    expect(
      SubagentChild.sessionMarker({ id: id("ses_child_marker_other"), parentID: parent, metadata: admitted }),
    ).toBeUndefined()
    expect(
      SubagentChild.sessionMarker({ id: child, parentID: id("ses_child_marker_other_parent"), metadata: admitted }),
    ).toBeUndefined()
    expect(SubagentChild.sessionMarker({ id: child, metadata: admitted })).toBeUndefined()
    // The stored marker attached to an internal Session.Info is read even when public metadata has no key.
    const info = SubagentChild.attachMarker(
      { id: child, parentID: parent, metadata: { source: "updated" } },
      { childID: child, parentID: parent, admitted: false },
    )
    expect(SubagentChild.sessionMarker(info)).toEqual({
      childID: child,
      parentID: parent,
      admitted: false,
    })
  })

  test("preserves other metadata while replacing an inherited marker", () => {
    const inherited = SubagentChild.admissionMetadata(parent, id("ses_child_marker_root"), true, { keep: "yes" })
    expect(SubagentChild.admissionMetadata(child, parent, false, inherited)).toEqual({
      keep: "yes",
      [SubagentChild.METADATA_KEY]: { childID: child, parentID: parent, admitted: false },
    })
  })

  test("stores the marker in a hidden metadata key stripped from public annotations", () => {
    const marker = { childID: child, parentID: parent, admitted: false }
    const stored = SubagentChild.admissionMetadata(child, parent, false, { keep: "yes" })
    expect(SubagentChild.readStored(stored)).toEqual({ marker, metadata: { keep: "yes" } })
    expect(SubagentChild.readStored(SubagentChild.writeStored({ keep: "yes" }, marker))).toEqual({
      marker,
      metadata: { keep: "yes" },
    })
    expect(SubagentChild.writeStored({ keep: "yes" }, undefined)).toEqual({ keep: "yes" })
    expect(SubagentChild.writeStored(undefined, undefined)).toBeNull()
  })

  test("only admitted or legacy parented children are eligible for the parent pool", () => {
    expect(SubagentChild.slotEligible({ id: id("ses_child_marker_primary") })).toBe(false)
    // Unmarked parented rows are legacy admitted children.
    expect(SubagentChild.slotEligible({ id: child, parentID: parent })).toBe(true)
    expect(
      SubagentChild.slotEligible({
        id: child,
        parentID: parent,
        metadata: SubagentChild.admissionMetadata(child, parent, true, undefined),
      }),
    ).toBe(true)
    expect(
      SubagentChild.slotEligible({
        id: child,
        parentID: parent,
        metadata: SubagentChild.admissionMetadata(child, parent, false, undefined),
      }),
    ).toBe(false)
    // A metadata update strips public annotations but the attached durable marker still decides eligibility.
    const updated = SubagentChild.attachMarker(
      { id: child, parentID: parent, metadata: { source: "linked-updated" } },
      { childID: child, parentID: parent, admitted: false },
    )
    expect(SubagentChild.slotEligible(updated)).toBe(false)
    // Automation run sessions never occupy a slot unless explicitly admitted through the subagent tool.
    const run = id("ses_aut_child_marker_run_1")
    expect(SubagentChild.slotEligible({ id: run, parentID: parent })).toBe(false)
    expect(
      SubagentChild.slotEligible({
        id: run,
        parentID: parent,
        metadata: SubagentChild.admissionMetadata(run, parent, false, undefined),
      }),
    ).toBe(false)
    expect(
      SubagentChild.slotEligible({
        id: run,
        parentID: parent,
        metadata: SubagentChild.admissionMetadata(run, parent, true, undefined),
      }),
    ).toBe(true)
  })
})
