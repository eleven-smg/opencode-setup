import { describe, expect, test } from "bun:test"
import { ROUTER_SCHEMA, parsePlan, planError } from "./structured"

const valid = {
  issues: [
    {
      title: "Write a script",
      category: "coding",
      detail: "Create hello.js that prints hello",
      sensitive: false,
      pieces: [],
    },
    {
      title: "Mixed request",
      category: "coding",
      detail: "Two jobs",
      sensitive: false,
      pieces: [
        { title: "Backend", category: "coding", detail: "Build API", sensitive: false },
        { title: "Docs", category: "writing", detail: "Write README", sensitive: false },
      ],
    },
  ],
}

describe("ROUTER_SCHEMA", () => {
  test("strict objects require every property and forbid extras", () => {
    const root = ROUTER_SCHEMA as any
    expect(root.additionalProperties).toBe(false)
    expect(root.required).toEqual(["issues"])
    const issue = root.properties.issues.items
    expect(issue.additionalProperties).toBe(false)
    expect(issue.required).toEqual(["title", "category", "detail", "sensitive", "pieces"])
    const piece = issue.properties.pieces.items
    expect(piece.additionalProperties).toBe(false)
    expect(piece.required).toEqual(["title", "category", "detail", "sensitive"])
  })
})

describe("parsePlan", () => {
  test("accepts a schema-valid plan", () => {
    const plan = parsePlan(JSON.stringify(valid))
    expect(plan.issues.length).toBe(2)
    expect(plan.issues[1].pieces.length).toBe(2)
  })

  test("rejects prose and fenced fragments instead of scraping JSON", () => {
    expect(() => parsePlan("Here is the plan:\n" + JSON.stringify(valid))).toThrow(/invalid JSON/)
    expect(() => parsePlan("```json\n" + JSON.stringify(valid) + "\n```")).toThrow(/invalid JSON/)
  })

  test("rejects truncated or malformed JSON", () => {
    expect(() => parsePlan('{"issues":[{"title":"a"')).toThrow(/invalid JSON/)
    expect(() => parsePlan("")).toThrow(/empty reply/)
  })

  test("rejects a JSON document that does not match the schema", () => {
    expect(() => parsePlan('{"tasks":[]}')).toThrow(/does not match/)
    expect(() => parsePlan(JSON.stringify({ issues: [{ title: "x", category: "coding", detail: "y", sensitive: false }] }))).toThrow(/pieces/)
    expect(() =>
      parsePlan(
        JSON.stringify({
          issues: [{ title: "x", category: "bogus", detail: "y", sensitive: false, pieces: [] }],
        }),
      ),
    ).toThrow(/category/)
    expect(() => parsePlan(JSON.stringify({ issues: "nope" }))).toThrow(/issues must be an array/)
  })

  test("planError reports null for valid and a reason for invalid", () => {
    expect(planError(valid)).toBeNull()
    expect(planError({ issues: [{ ...valid.issues[0], extra: true }] })).toContain("unexpected field extra")
    expect(planError({ issues: [{ ...valid.issues[0], sensitive: "no" }] })).toContain("sensitive must be a boolean")
  })
})
