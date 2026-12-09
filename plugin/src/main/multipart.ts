// ─── Manual multipart/form-data builder ────────────────────────────────────
// The Figma main-thread sandbox has no FormData / TextEncoder, so we build the
// multipart body by hand. Used to attach the frame PNG to a stock PocketBase
// `create` request (frames.image file field).

/** UTF-8 encode a string, as TextEncoder would. Text parts carry frame and
 *  layer names, so anything beyond ASCII (accents, dashes, emoji) must survive. */
export function stringToUint8Array(str: string): Uint8Array {
  const bytes: number[] = []
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdfff) {
      const next = str.charCodeAt(i + 1)
      if (code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00)
        i++
      } else {
        code = 0xfffd
      }
    }
    if (code < 0x80) {
      bytes.push(code)
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      )
    }
  }
  return new Uint8Array(bytes)
}

export function randomBoundary(): string {
  let s = ""
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
  for (let i = 0; i < 13; i++) s += chars[Math.floor(Math.random() * chars.length)]
  return `----WebKitFormBoundary${s}`
}

export interface MultipartField {
  name: string
  value: string
}

export interface MultipartFile {
  name: string // form field name
  fileName: string
  contentType: string
  bytes: Uint8Array
}

/** Assemble a multipart body of plain text fields + one or more file parts. */
export function buildMultipartBody(
  boundary: string,
  fields: MultipartField[],
  files: MultipartFile[],
): Uint8Array {
  const chunks: Uint8Array[] = []

  for (const field of fields) {
    const header =
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="${field.name}"\r\n\r\n` +
      `${field.value}\r\n`
    chunks.push(stringToUint8Array(header))
  }

  for (const file of files) {
    const header =
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="${file.name}"; filename="${file.fileName}"\r\n` +
      `Content-Type: ${file.contentType}\r\n\r\n`
    chunks.push(stringToUint8Array(header))
    chunks.push(file.bytes)
    chunks.push(stringToUint8Array("\r\n"))
  }

  chunks.push(stringToUint8Array(`--${boundary}--\r\n`))

  const total = chunks.reduce((sum, c) => sum + c.length, 0)
  const body = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.length
  }
  return body
}

/**
 * PocketBase `/api/batch` multipart shape:
 * - `@jsonPayload` — serialized `{ requests: [...] }`
 * - `requests.N.fileField` — file parts keyed by request index
 */
export function buildBatchMultipartBody(
  boundary: string,
  jsonPayload: string,
  files: MultipartFile[],
): Uint8Array {
  return buildMultipartBody(
    boundary,
    [{ name: "@jsonPayload", value: jsonPayload }],
    files,
  )
}
