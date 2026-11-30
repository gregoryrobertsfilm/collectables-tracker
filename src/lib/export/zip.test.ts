import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { crc32, dosDateTime, zipFiles } from './zip'

const utf8 = (text: string) => new TextEncoder().encode(text)

type Parsed = { name: string; data: Uint8Array; crc: number; storedSize: number; realSize: number; method: number; flags: number; date: number; time: number; version: number }

/**
 * Reads an archive back the way an unzip tool does: find the end record, walk the central
 * directory, follow each record to its local header, and check the two agree.
 */
function readZip(zip: Uint8Array): Parsed[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  const end = zip.length - 22
  expect(view.getUint32(end, true)).toBe(0x06054b50)
  expect(view.getUint16(end + 4, true)).toBe(0) // this disk
  expect(view.getUint16(end + 6, true)).toBe(0) // directory disk
  const count = view.getUint16(end + 10, true)
  expect(view.getUint16(end + 8, true)).toBe(count)
  const centralSize = view.getUint32(end + 12, true)
  const centralStart = view.getUint32(end + 16, true)
  expect(view.getUint16(end + 20, true)).toBe(0) // no comment
  expect(centralStart + centralSize).toBe(end)

  const decoder = new TextDecoder('utf-8', { fatal: true })
  const out: Parsed[] = []
  let at = centralStart
  let expectedLocal = 0
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50)
    const version = view.getUint16(at + 6, true)
    const flags = view.getUint16(at + 8, true)
    const method = view.getUint16(at + 10, true)
    const time = view.getUint16(at + 12, true)
    const date = view.getUint16(at + 14, true)
    const crc = view.getUint32(at + 16, true)
    const storedSize = view.getUint32(at + 20, true)
    const realSize = view.getUint32(at + 24, true)
    const nameLength = view.getUint16(at + 28, true)
    const extraLength = view.getUint16(at + 30, true)
    const commentLength = view.getUint16(at + 32, true)
    const local = view.getUint32(at + 42, true)
    const nameBytes = zip.subarray(at + 46, at + 46 + nameLength)
    const name = decoder.decode(nameBytes)
    at += 46 + nameLength + extraLength + commentLength

    // The local header must say the same things, and the files must follow one another with no gaps.
    expect(local).toBe(expectedLocal)
    expect(view.getUint32(local, true)).toBe(0x04034b50)
    expect(view.getUint16(local + 4, true)).toBe(version)
    expect(view.getUint16(local + 6, true)).toBe(flags)
    expect(view.getUint16(local + 8, true)).toBe(method)
    expect(view.getUint16(local + 10, true)).toBe(time)
    expect(view.getUint16(local + 12, true)).toBe(date)
    expect(view.getUint32(local + 14, true)).toBe(crc)
    expect(view.getUint32(local + 18, true)).toBe(storedSize)
    expect(view.getUint32(local + 22, true)).toBe(realSize)
    expect(view.getUint16(local + 26, true)).toBe(nameLength)
    const localExtra = view.getUint16(local + 28, true)
    expect([...zip.subarray(local + 30, local + 30 + nameLength)]).toEqual([...nameBytes])
    const dataStart = local + 30 + nameLength + localExtra
    const data = zip.subarray(dataStart, dataStart + storedSize)
    expectedLocal = dataStart + storedSize

    out.push({ name, data, crc, storedSize, realSize, method, flags, date, time, version })
  }
  expect(at).toBe(end)
  expect(expectedLocal).toBe(centralStart)
  return out
}

describe('crc32', () => {
  it('gives the standard check value for "123456789"', () => {
    expect(crc32(utf8('123456789'))).toBe(0xcbf43926)
  })

  it('gives the known values for nothing, one letter and a sentence', () => {
    expect(crc32(new Uint8Array(0))).toBe(0)
    expect(crc32(utf8('a'))).toBe(0xe8b7be43)
    expect(crc32(utf8('The quick brown fox jumps over the lazy dog'))).toBe(0x414fa339)
  })

  it('is always an unsigned number', () => {
    for (const text of ['', 'a', 'abc', '123456789', '\u0000\u0000\u0000\u0000']) expect(crc32(utf8(text))).toBeGreaterThanOrEqual(0)
  })
})

describe('dosDateTime', () => {
  it('packs a date and time in two-second steps, in the device’s own time zone', () => {
    const { date, time } = dosDateTime(new Date(2026, 10, 30, 14, 45, 37))
    expect(date).toBe(((2026 - 1980) << 9) | (11 << 5) | 30)
    expect(time).toBe((14 << 11) | (45 << 5) | 18)
  })

  it('stays inside what the format can hold', () => {
    expect(dosDateTime(new Date(1970, 0, 1))).toEqual({ date: (1 << 5) | 1, time: 0 })
    expect(dosDateTime(new Date(Number.NaN))).toEqual({ date: (1 << 5) | 1, time: 0 })
    expect(dosDateTime(new Date(2200, 5, 5)).date).toBe((127 << 9) | (12 << 5) | 31)
  })
})

describe('zipFiles', () => {
  const when = new Date(2026, 10, 30, 9, 17, 4)
  const files = [
    { name: 'READ-ME.txt', data: utf8('Hello.\r\nAmounts are US dollars.\r\n') },
    { name: 'copies.csv', data: utf8('\uFEFFCode,Figure\r\nC-0001,"Draco Malfoy (Chase)"\r\n') },
    { name: 'empty.csv', data: new Uint8Array(0) },
    { name: 'Pokémon – “Chase” 🙂.csv', data: utf8('é’🙂') },
    { name: 'folder/inside.bin', data: Uint8Array.from({ length: 1000 }, (_, i) => (i * 7) % 256) },
  ]

  it('reads back with the same names, sizes, checksums and bytes', () => {
    const back = readZip(zipFiles(files, when))
    expect(back.map((entry) => entry.name)).toEqual(files.map((file) => file.name))
    for (const [index, entry] of back.entries()) {
      const original = files[index].data
      expect(entry.realSize).toBe(original.length)
      expect(entry.storedSize).toBe(original.length)
      expect(entry.crc).toBe(crc32(original))
      expect(crc32(entry.data)).toBe(entry.crc)
      expect([...entry.data]).toEqual([...original])
    }
  })

  it('stores without compressing, marks names as UTF-8 and stamps the date', () => {
    const stamp = dosDateTime(when)
    for (const entry of readZip(zipFiles(files, when))) {
      expect(entry.method).toBe(0)
      expect(entry.flags).toBe(0x0800)
      expect(entry.version).toBe(20)
      expect(entry.date).toBe(stamp.date)
      expect(entry.time).toBe(stamp.time)
    }
  })

  it('is exactly as long as its parts', () => {
    const nameBytes = files.reduce((sum, file) => sum + utf8(file.name).length, 0)
    const dataBytes = files.reduce((sum, file) => sum + file.data.length, 0)
    expect(zipFiles(files, when).length).toBe(files.length * (30 + 46) + 2 * nameBytes + dataBytes + 22)
  })

  it('makes a valid empty archive', () => {
    const zip = zipFiles([], when)
    expect(zip.length).toBe(22)
    expect(readZip(zip)).toEqual([])
  })

  it('does not change the bytes it was given', () => {
    const data = utf8('keep me')
    const copy = [...data]
    zipFiles([{ name: 'a.txt', data }], when)
    expect([...data]).toEqual(copy)
  })

  it('reads a slice of a larger buffer correctly', () => {
    const big = utf8('xxHELLOxx')
    const back = readZip(zipFiles([{ name: 'a.txt', data: big.subarray(2, 7) }], when))
    expect(new TextDecoder().decode(back[0].data)).toBe('HELLO')
  })

  it('refuses two files with one name, an empty name, and names that could escape the folder', () => {
    const data = utf8('x')
    expect(() => zipFiles([{ name: 'a.csv', data }, { name: 'a.csv', data }], when)).toThrow(/same name/)
    expect(() => zipFiles([{ name: '', data }], when)).toThrow(/needs a name/)
    for (const name of ['/etc/passwd', '../up.csv', 'a/../../b.csv', 'C:\\x.csv', 'back\\slash.csv', 'c:thing']) {
      expect(() => zipFiles([{ name, data }], when)).toThrow(/Not a safe file name/)
    }
  })

  // The real proof: the computer's own unzip tool accepts the archive and gets the same files out.
  const unzip = spawnSync('unzip', ['-v'], { encoding: 'utf8' })
  const hasUnzip = unzip.status === 0
  it.skipIf(!hasUnzip)('opens with the computer’s own unzip tool', () => {
    const folder = mkdtempSync(join(tmpdir(), 'zip-test-'))
    try {
      const path = join(folder, 'test.zip')
      const plain = files.filter((file) => /^[\x20-\x7e]+$/.test(file.name))
      writeFileSync(path, zipFiles(files, when))
      const test = spawnSync('unzip', ['-t', path], { encoding: 'utf8' })
      expect(test.status, test.stdout + test.stderr).toBe(0)
      expect(test.stdout).toContain('No errors detected')
      for (const file of plain) {
        const piped = spawnSync('unzip', ['-p', path, file.name])
        expect(piped.status).toBe(0)
        expect([...piped.stdout]).toEqual([...file.data])
      }
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})
