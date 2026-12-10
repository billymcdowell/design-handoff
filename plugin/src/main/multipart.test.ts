import { describe, expect, test } from "vitest"
import { buildMultipartBody, stringToUint8Array } from "./multipart"

describe("stringToUint8Array", () => {
  test.each(["plain ascii", "Écran d’accueil", "Checkout – step 2", "Home 🏠", "ホーム", "mixed é – 🏠 ホ"])(
    "encodes %s like TextEncoder",
    (text) => {
      expect(Array.from(stringToUint8Array(text))).toEqual(Array.from(new TextEncoder().encode(text)))
    },
  )

  test("replaces a lone surrogate like TextEncoder", () => {
    const text = "a\ud800b"
    expect(Array.from(stringToUint8Array(text))).toEqual(Array.from(new TextEncoder().encode(text)))
  })
})

describe("buildMultipartBody", () => {
  test("keeps non-ASCII field values intact", async () => {
    const boundary = "----test"
    const body = buildMultipartBody(boundary, [{ name: "name", value: "Écran 🏠" }], [])
    const form = await new Response(body as BodyInit, {
      headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
    }).formData()
    expect(form.get("name")).toBe("Écran 🏠")
  })
})
