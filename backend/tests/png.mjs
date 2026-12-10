// Builds real PNG files of any size, for tests that check image handling such
// as PocketBase thumbs. Node only: uses zlib, no dependencies.

import { crc32, deflateSync } from "node:zlib"

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const typeAndData = Buffer.concat([Buffer.from(type, "ascii"), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(typeAndData))
  return Buffer.concat([length, typeAndData, crc])
}

/**
 * An RGB PNG of `width` × `height`. The top half is `top` and the bottom half
 * `bottom`, so a crop from the top can be told apart from one from the middle.
 * @param {number} width
 * @param {number} height
 * @param {{ top?: [number, number, number], bottom?: [number, number, number] }} [colors]
 */
export function solidPng(width, height, { top = [37, 99, 235], bottom = [234, 88, 12] } = {}) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // colour type: RGB
  const rowLength = 1 + width * 3
  const raw = Buffer.alloc(rowLength * height)
  for (let y = 0; y < height; y++) {
    const [r, g, b] = y < height / 2 ? top : bottom
    const row = y * rowLength // filter byte 0 (none) stays at raw[row]
    for (let x = 0; x < width; x++) {
      const i = row + 1 + x * 3
      raw[i] = r
      raw[i + 1] = g
      raw[i + 2] = b
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

/** Width and height from a PNG's IHDR chunk. */
export function pngSize(bytes) {
  const buf = Buffer.from(bytes)
  if (buf.toString("ascii", 12, 16) !== "IHDR") throw new Error("not a PNG")
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}
