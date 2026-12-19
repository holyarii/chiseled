import { unzipSync } from 'fflate'

const MAX_ARCHIVE = 64 * 1024 * 1024
const MAX_FILE = 32 * 1024 * 1024
const MAX_TOTAL = 128 * 1024 * 1024
const MAX_FILES = 4000
const decoder = new TextDecoder('utf-8', { fatal: true })

function validPath(path: string) {
  return !!path && !/[\\\x00-\x1f\x7f:]/.test(path) && !path.startsWith('/') &&
    path.replace(/\/$/, '').split('/').every(part => !!part && part !== '.' && part !== '..')
}

export function resolvePath(base: string, reference: string, root = ''): string | undefined {
  const raw = reference.trim().split(/[?#]/, 1)[0]
  if (!raw || /^(?:\/\/|[a-z][a-z\d+.-]*:)/i.test(raw)) return
  let path: string
  try { path = decodeURIComponent(raw) } catch { return }
  if (/[\\\x00-\x1f:]/.test(path) || path.startsWith('//')) return
  const parts = path.startsWith('/') ? root.split('/').filter(Boolean) : base.split('/').slice(0, -1)
  const floor = path.startsWith('/') ? parts.length : 0
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') { if (parts.length <= floor) return; parts.pop() }
    else parts.push(part)
  }
  const result = parts.join('/')
  return validPath(result) ? result : undefined
}

function crc32(bytes: Uint8Array) {
  let crc = -1
  for (const byte of bytes) {
    crc ^= byte
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return (crc ^ -1) >>> 0
}

// Check the directory before allocating decompression buffers.
export function importZip(bytes: Uint8Array): Project {
  const fail = (): never => { throw new Error('Invalid or unsupported ZIP archive.') }
  if (bytes.length > MAX_ARCHIVE || bytes.length < 22) fail()
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (n: number) => view.getUint16(n, true)
  const u32 = (n: number) => view.getUint32(n, true)
  let end = bytes.length - 22
  for (; end >= Math.max(0, bytes.length - 65557); end--) {
    if (u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.length) break
  }
  if (end < Math.max(0, bytes.length - 65557)) fail()
  const count = u16(end + 10), start = u32(end + 16), size = u32(end + 12)
  if (u16(end + 4) || u16(end + 6) || u16(end + 8) !== count || !count || count > MAX_FILES || start + size !== end) fail()
  let pos = start, total = 0
  const entries = new Map<string, { size: number; crc: number }>()
  const ranges: [number, number][] = []
  for (let i = 0; i < count; i++) {
    if (pos + 46 > end || u32(pos) !== 0x02014b50) fail()
    const flags = u16(pos + 8), method = u16(pos + 10), compressed = u32(pos + 20)
    const length = u32(pos + 24), nameLen = u16(pos + 28), extra = u16(pos + 30), comment = u16(pos + 32)
    const local = u32(pos + 42), next = pos + 46 + nameLen + extra + comment
    if (next > end || flags & ~0x808 || ![0, 8].includes(method) || u16(pos + 34) ||
      ((u32(pos + 38) >>> 16) & 0xf000) === 0xa000 || length > MAX_FILE ||
      (method === 0 && compressed !== length) || (method === 8 && length > compressed * 1032)) fail()
    let name: string
    try { name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen)) } catch { return fail() }
    if (!validPath(name) || entries.has(name) || local + 30 > start || u32(local) !== 0x04034b50) fail()
    const localName = u16(local + 26), localExtra = u16(local + 28)
    const dataStart = local + 30 + localName + localExtra
    if (u16(local + 6) !== flags || u16(local + 8) !== method || localName !== nameLen ||
      dataStart + compressed > start ||
      !bytes.subarray(local + 30, local + 30 + localName).every((b, j) => b === bytes[pos + 46 + j])) fail()
    ranges.push([local, dataStart + compressed])
    total += length
    if (total > MAX_TOTAL || (name.endsWith('/') && length)) fail()
    entries.set(name, { size: length, crc: u32(pos + 16) })
    pos = next
  }
  if (pos !== end) fail()
  ranges.sort((a, b) => a[0] - b[0])
  if (ranges.some((r, i) => i > 0 && r[0] < ranges[i - 1][1])) fail()
  let files: Record<string, Uint8Array>
  try { files = unzipSync(bytes) } catch { return fail() }
  const content = new Map<string, Uint8Array>()
  for (const [name, entry] of entries) {
    const data = files[name]
    if (!data || data.length !== entry.size || crc32(data) !== entry.crc) fail()
    if (!name.endsWith('/')) content.set(name, data)
  }
  const project = new Project(content)
  if (!project.entries().length) throw new Error('The archive contains no HTML entry points.')
  return project
}

export class Project {
  private original: Map<string, Uint8Array>
  private changes = new Map<string, Uint8Array>()
  version = 0
  constructor(files: Map<string, Uint8Array>) {
    this.original = new Map([...files].map(([path, data]) => [path, data.slice()]))
  }
  paths() { return [...this.original.keys()].sort() }
  root() {
    const paths = this.paths().filter(p => !p.startsWith('__MACOSX/') && !/(^|\/)\.DS_Store$/.test(p))
    const parts = (paths[0] ?? '').split('/').slice(0, -1)
    while (parts.length && !paths.every(p => p.startsWith(parts.join('/') + '/'))) parts.pop()
    return parts.join('/')
  }
  entries() { return this.paths().filter(p => /\.html?$/i.test(p)) }
  list(directory = '') {
    const prefix = directory ? directory.replace(/\/$/, '') + '/' : ''
    return [...new Set(this.paths().filter(p => p.startsWith(prefix)).map(p => p.slice(prefix.length).split('/')[0]))]
  }
  read(path: string, original = false) { return (original ? this.original.get(path) : this.changes.get(path) ?? this.original.get(path))?.slice() }
  text(path: string, original = false) { const data = this.read(path, original); return data && new TextDecoder('utf-8', { ignoreBOM: true }).decode(data) }
  source(path: string) {
    const data = this.read(path)
    if (!data) throw new Error('Source file is missing.')
    try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data) }
    catch { throw new Error('Editing requires UTF-8 source to preserve the original file.') }
  }
  update(path: string, data: Uint8Array) {
    if (!this.original.has(path)) throw new Error('File does not exist.')
    this.version++
    const initial = this.original.get(path)!
    if (initial.length === data.length && initial.every((b, i) => b === data[i])) this.changes.delete(path)
    else this.changes.set(path, data.slice())
  }
  modified() { return [...this.changes.keys()] }
}
