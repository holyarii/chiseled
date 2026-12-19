import test from 'node:test'
import assert from 'node:assert/strict'
import { zipSync, strToU8 } from 'fflate'
import { importZip, resolvePath } from '../src/project.ts'
import { previewAssets } from '../src/assets.ts'

test('resolves nested pages and root URLs within a wrapped ZIP', () => {
  const files = {
    'portfolio/index.html': '',
    'portfolio/pages/about.html': '<link rel="stylesheet" href="/assets/css/main.css"><img src="../assets/img/photo.png">',
    'portfolio/assets/css/main.css': '',
    'portfolio/assets/css/theme.css': '',
    'portfolio/assets/img/photo.png': 'image bytes',
    'portfolio/assets/fonts/site.woff2': 'font bytes',
    '__MACOSX/._portfolio': '',
  }
  const project = importZip(zipSync(Object.fromEntries(Object.entries(files).map(([p, s]) => [p, strToU8(s)]))))
  const { resolve, asset, css } = previewAssets(project)
  assert.equal(project.root(), 'portfolio')
  assert.equal(resolve('portfolio/pages/about.html', '/assets/css/main.css?v=1'), 'portfolio/assets/css/main.css')
  assert.equal(resolve('portfolio/pages/about.html', '../assets/css/main.css'), 'portfolio/assets/css/main.css')
  assert.equal(resolve('portfolio/pages/about.html', '/../private'), undefined)
  assert.equal(resolvePath('portfolio/pages/about.html', 'https://example.com/a'), undefined)
  assert.match(asset('portfolio/pages/about.html', '../assets/img/photo.png'), /^data:image\/png;base64,/)
  project.update('portfolio/assets/css/theme.css', strToU8('body { background: url(../img/photo.png) }'))
  const result = css('@import "theme.css"; @font-face { src: url("../fonts/site.woff2?v=1") }', 'portfolio/assets/css/main.css')
  assert.match(result, /data:image\/png;base64,/)
  assert.match(result, /data:font\/woff2;base64,/)
  assert.doesNotMatch(result, /@import|\.woff2/)
  assert.equal(asset('portfolio/pages/about.html', '//example.com/a.png'), '')
  assert.equal(asset('portfolio/pages/about.html', '/missing.png'), '')
  assert.doesNotThrow(() => css('@import url(""); a { background: url("") }', 'portfolio/assets/css/main.css'))
  assert.doesNotMatch(previewAssets(project, true).css('@import "theme.css";', 'portfolio/assets/css/main.css'), /background/)
})

test('preserves CSS text, import position, fragments and embedded assets', () => {
  const project = importZip(zipSync({
    'index.html': strToU8('<!doctype html>'),
    'theme.css': strToU8('.theme { color: red }'),
  }))
  const { css, asset } = previewAssets(project)
  const result = css('/* @import "missing.css"; */ @layer base; @import "theme.css"; .x::after { content: "url(missing.png)"; fill: url(#paint); width: 100% }', 'index.html')
  assert.ok(result.indexOf('@layer base;') < result.indexOf('.theme'))
  assert.match(result, /content: "url\(missing\.png\)"/)
  assert.match(result, /url\("#paint"\)/)
  assert.equal(asset('index.html', 'data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA')
  assert.equal(asset('index.html', 'data:image/svg+xml;base64,AAAA'), '')
  assert.match(css('@import "theme.css" layer(components) supports(display: grid) screen;', 'index.html'),
    /@layer components\{@supports \(display: grid\)\{@media screen\{/)
})
