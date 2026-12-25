import { CATEGORY_NAMES } from "./models"

// Opening line of the classifier prompt; tests assert on it to confirm the
// strict router prompt was sent.
export const CLASSIFIER_MARKER = "You are a task router."

export type RouterPiece = {
  title: string
  category: string
  detail: string
  sensitive: boolean
}

export type RouterIssue = RouterPiece & {
  pieces: RouterPiece[]
}

export type RouterPlan = {
  issues: RouterIssue[]
}

const STRING = { type: "string" } as const
const BOOLEAN = { type: "boolean" } as const
const CATEGORY = { type: "string", enum: [...CATEGORY_NAMES] } as const

// Strict JSON Schema for the classifier reply. Every object sets
// additionalProperties: false and lists every property as required, which is
// what strict structured-output modes expect.
export const ROUTER_SCHEMA = {
  type: "object",
  properties: {
    issues: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: STRING,
          category: CATEGORY,
          detail: STRING,
          sensitive: BOOLEAN,
          pieces: {
            type: "array",
            items: {
              type: "object",
              properties: {
                title: STRING,
                category: CATEGORY,
                detail: STRING,
                sensitive: BOOLEAN,
              },
              required: ["title", "category", "detail", "sensitive"],
              additionalProperties: false,
            },
          },
        },
        required: ["title", "category", "detail", "sensitive", "pieces"],
        additionalProperties: false,
      },
    },
  },
  required: ["issues"],
  additionalProperties: false,
} as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function pieceError(value: unknown, path: string, withPieces: boolean): string | null {
  if (!isRecord(value)) return path + " must be an object"
  const allowed = withPieces
    ? ["title", "category", "detail", "sensitive", "pieces"]
    : ["title", "category", "detail", "sensitive"]
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) return path + " has unexpected field " + key
  }
  for (const key of ["title", "detail"] as const) {
    if (typeof value[key] !== "string") return path + "." + key + " must be a string"
  }
  if (typeof value.category !== "string" || !CATEGORY_NAMES.includes(value.category)) {
    return path + ".category must be one of " + CATEGORY_NAMES.join(", ")
  }
  if (typeof value.sensitive !== "boolean") return path + ".sensitive must be a boolean"
  if (withPieces) {
    if (!Array.isArray(value.pieces)) return path + ".pieces must be an array"
    for (let i = 0; i < value.pieces.length; i += 1) {
      const error = pieceError(value.pieces[i], path + ".pieces[" + i + "]", false)
      if (error) return error
    }
  }
  return null
}

// Returns null when the value matches ROUTER_SCHEMA, otherwise a short reason.
export function planError(value: unknown): string | null {
  if (!isRecord(value)) return "reply must be a JSON object"
  for (const key of Object.keys(value)) {
    if (key !== "issues") return "unexpected field " + key
  }
  if (!Array.isArray(value.issues)) return "issues must be an array"
  for (let i = 0; i < value.issues.length; i += 1) {
    const error = pieceError(value.issues[i], "issues[" + i + "]", true)
    if (error) return error
  }
  return null
}

// Parse a classifier reply. Only a complete, schema-valid JSON document is
// accepted. Text is never scraped for a {...} fragment and malformed JSON is
// never repaired: a bad reply is an error so the caller can try the next
// classifier model.
export function parsePlan(text: string): RouterPlan {
  const body = String(text ?? "").trim()
  if (!body) throw new Error("classifier returned an empty reply")
  let value: unknown
  try {
    value = JSON.parse(body)
  } catch (error: any) {
    throw new Error("classifier returned invalid JSON: " + String(error?.message ?? error))
  }
  const error = planError(value)
  if (error) throw new Error("classifier reply does not match the router schema: " + error)
  return value as RouterPlan
}
