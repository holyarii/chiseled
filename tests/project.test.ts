import test from 'node:test'
import assert from 'node:assert/strict'
import { zipSync, strToU8 } from 'fflate'
import { importZip, resolvePath } from '../src/project.ts'

const archive = (files: Record<string, string>) => zipSync(Object.fromEntries(
  Object.entries(files).map(([name, text]) => [name, strToU8(text)])
))

test('imports nested files and keeps the original immutable', () => {
  const project = importZip(archive({ 'site/index.html': '<p>Hello</p>', 'site/css/main.css': 'p{}', 'site/app.js': 'alert(1)' }))
  assert.deepEqual(project.entries(), ['site/index.html'])
  assert.deepEqual(project.list('site'), ['app.js', 'css', 'index.html'])
  assert.equal(resolvePath('site/css/main.css', '../img/a.png?v=2#x'), 'site/img/a.png')
  assert.equal(resolvePath('site/index.html', '../../secret'), undefined)
  assert.equal(resolvePath('site/index.html', '//example.org/x'), undefined)
  project.update('site/index.html', strToU8('changed'))
  assert.equal(project.text('site/index.html', true), '<p>Hello</p>')
  assert.deepEqual(project.modified(), ['site/index.html'])
  project.update('site/index.html', strToU8('<p>Hello</p>'))
  assert.deepEqual(project.modified(), [])
})

test('rejects malformed, traversing and corrupt archives', () => {
  assert.throws(() => importZip(new Uint8Array(30)))
  assert.throws(() => importZip(archive({ '../index.html': 'bad' })))
  assert.throws(() => importZip(archive({ '/index.html': 'bad' })))
  const corrupt = archive({ 'index.html': 'hello' })
  const central = new DataView(corrupt.buffer, corrupt.byteOffset).getUint32(corrupt.length - 6, true)
  corrupt[central + 16] ^= 1
  assert.throws(() => importZip(corrupt))
})
