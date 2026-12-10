import { describe, expect, test } from "vitest"
import "../test/figmaStub"
import { normalizeServerUrl } from "./server"

describe("normalizeServerUrl", () => {
  test.each([
    ["handoff.example.com", "https://handoff.example.com"],
    ["  https://Handoff.Example.com/projects/abc?x=1 ", "https://handoff.example.com"],
    ["http://10.0.0.5:8090/", "http://10.0.0.5:8090"],
    ["localhost:8090", "http://localhost:8090"],
    ["127.0.0.1:8090/_/", "http://127.0.0.1:8090"],
  ])("%s → %s", (input, expected) => {
    expect(normalizeServerUrl(input)).toBe(expected)
  })

  test.each(["", "   ", "https://"])("rejects %j", (input) => {
    expect(normalizeServerUrl(input)).toBeNull()
  })
})
