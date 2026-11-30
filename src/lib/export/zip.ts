/**
 * A very small ZIP writer: it bundles files into one .zip WITHOUT compressing them
 * ("stored"), which is all the export needs and keeps this short enough to check by eye.
 * Every computer and phone opens the result with what it already has.
 *
 * The layout (PKWARE's APPNOTE, the ZIP standard), all numbers little-endian:
 *
 *   for each file:   a 30-byte local header, the file's name, the file's bytes
 *   then, per file:  a 46-byte central directory record and the name again
 *   then:            a 22-byte "end of central directory" record
 *
 * Names are written as UTF-8 and say so (general-purpose flag bit 11).
 */

export type ZipEntry = { name: string; data: Uint8Array }

const LOCAL_SIGNATURE = 0x04034b50
const CENTRAL_SIGNATURE = 0x02014b50
const END_SIGNATURE = 0x06054b50
/** ZIP version 2.0: the plainest kind, readable by everything. */
const VERSION = 20
/** Bit 11: the file name is UTF-8. */
const FLAG_UTF8 = 0x0800
const METHOD_STORED = 0
/** The classic format holds sizes and offsets in 32 bits and the number of files in 16. */
const MAX_32 = 0xffffffff
const MAX_FILES = 0xffff

/** The CRC-32 lookup table (polynomial 0xEDB88320, the one ZIP, PNG and gzip all use). */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

/** The CRC-32 checksum of some bytes, as an unsigned number. crc32("123456789") is 0xCBF43926. */
export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/**
 * A date and time the way ZIP stores them (MS-DOS format, the device's own time zone,
 * two-second steps). The format starts in 1980 and ends in 2107.
 */
export function dosDateTime(when: Date): { date: number; time: number } {
  const year = when.getFullYear()
  if (Number.isNaN(year) || year < 1980) return { date: (1 << 5) | 1, time: 0 } // 1 January 1980
  if (year > 2107) return { date: ((2107 - 1980) << 9) | (12 << 5) | 31, time: (23 << 11) | (59 << 5) | 29 }
  return {
    date: ((year - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate(),
    time: (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1),
  }
}

function checkName(name: string, seen: Set<string>): void {
  if (name === '') throw new Error('A file in a zip needs a name')
  // A zip uses forward slashes for folders; a leading slash, a drive letter or ".." would let a
  // file land outside the folder it is unzipped into.
  if (name.startsWith('/') || name.includes('\\') || /^[A-Za-z]:/.test(name) || name.split('/').includes('..')) {
    throw new Error(`Not a safe file name for a zip: "${name}"`)
  }
  if (seen.has(name)) throw new Error(`Two files in the zip have the same name: "${name}"`)
  seen.add(name)
}

/**
 * Bundles files into one ZIP archive, uncompressed. `when` is the date and time stamped on
 * every file inside.
 */
export function zipFiles(files: ZipEntry[], when: Date): Uint8Array<ArrayBuffer> {
  if (files.length > MAX_FILES) throw new Error('Too many files for one zip')
  const encoder = new TextEncoder()
  const seen = new Set<string>()
  const entries = files.map((file) => {
    checkName(file.name, seen)
    const name = encoder.encode(file.name)
    if (name.length > 0xffff) throw new Error(`File name too long for a zip: "${file.name}"`)
    if (file.data.length > MAX_32) throw new Error(`"${file.name}" is too large for this kind of zip`)
    return { name, data: file.data, crc: crc32(file.data) }
  })

  const localSize = entries.reduce((sum, entry) => sum + 30 + entry.name.length + entry.data.length, 0)
  const centralSize = entries.reduce((sum, entry) => sum + 46 + entry.name.length, 0)
  if (localSize > MAX_32 || centralSize > MAX_32) throw new Error('Too much data for this kind of zip')

  const out = new Uint8Array(localSize + centralSize + 22)
  const view = new DataView(out.buffer)
  const { date, time } = dosDateTime(when)
  let at = 0
  const u16 = (value: number) => {
    view.setUint16(at, value, true)
    at += 2
  }
  const u32 = (value: number) => {
    view.setUint32(at, value, true)
    at += 4
  }
  const bytes = (value: Uint8Array) => {
    out.set(value, at)
    at += value.length
  }

  const offsets: number[] = []
  for (const entry of entries) {
    offsets.push(at)
    u32(LOCAL_SIGNATURE)
    u16(VERSION) // version needed to open it
    u16(FLAG_UTF8)
    u16(METHOD_STORED)
    u16(time)
    u16(date)
    u32(entry.crc)
    u32(entry.data.length) // size as stored
    u32(entry.data.length) // real size (the same: nothing is compressed)
    u16(entry.name.length)
    u16(0) // no extra field
    bytes(entry.name)
    bytes(entry.data)
  }

  const centralStart = at
  for (const [index, entry] of entries.entries()) {
    u32(CENTRAL_SIGNATURE)
    u16(VERSION) // made by
    u16(VERSION) // version needed to open it
    u16(FLAG_UTF8)
    u16(METHOD_STORED)
    u16(time)
    u16(date)
    u32(entry.crc)
    u32(entry.data.length)
    u32(entry.data.length)
    u16(entry.name.length)
    u16(0) // no extra field
    u16(0) // no comment
    u16(0) // starts on disk 0
    u16(0) // internal attributes
    u32(0) // external attributes
    u32(offsets[index])
    bytes(entry.name)
  }

  u32(END_SIGNATURE)
  u16(0) // this disk
  u16(0) // the disk the directory starts on
  u16(entries.length)
  u16(entries.length)
  u32(centralSize)
  u32(centralStart)
  u16(0) // no comment
  return out
}
