import test from 'node:test'
import assert from 'node:assert/strict'
import { unzipSync } from 'fflate'
import { Project } from '../src/project.ts'
import { htmlNodes, sourceRules, suggestedTarget, declaration } from '../src/editing.ts'
import { textRuns } from '../src/textEditing.ts'
import { EditHistory } from '../src/history.ts'
import { exportProject } from '../src/exportProject.ts'
import { readMessage } from '../src/bridgeMessages.ts'

const encode = (s: string) => new TextEncoder().encode(s)
const decode = (b: Uint8Array) => new TextDecoder().decode(b)
function fixture() {
  const html = '<!doctype html><html><head><link rel="stylesheet" href="site.css"></head><body><p>Hello <strong>world</strong> again<br>today</p><button>Go</button></body></html>'
  const css = '/* keep */\n@media (max-width: 600px) { p { width: 80%; padding: 1rem; } }\np { color: red; display: grid; grid-template-columns: 1fr 1fr; opacity: .8; border-radius: 2px; }'
  const project = new Project(new Map([['index.html', encode(html)], ['site.css', encode(css)], ['image.bin', new Uint8Array([0, 255])]]))
  const id = (tag: string) => htmlNodes(html).find(n => n.node.tagName === tag)!.id
  return { project, html, css, id, history: new EditHistory(project) }
}

test('text edits preserve nested markup, line breaks, escaping and original bytes', () => {
  const { project, html, id, history } = fixture()
  const p = id('p'), strong = id('strong')
  assert.deepEqual(textRuns(html, p).map(r => r.value), ['Hello ', ' again\ntoday'])
  history.text('index.html', strong, 0, 'world', '<planet>&')
  assert.equal(project.text('index.html'), html.replace('world', '&lt;planet&gt;&amp;'))
  history.text('index.html', p, 1, ' again\ntoday', ' later\ntomorrow')
  assert.match(project.text('index.html')!, /<strong>&lt;planet&gt;&amp;<\/strong> later<br>tomorrow/)
  history.text('index.html', strong, 0, '<planet>&', '')
  assert.match(project.text('index.html')!, /<strong><\/strong>/)
  history.undo()
  assert.match(project.text('index.html')!, /&lt;planet&gt;&amp;/)
  history.redo()
  history.resetNode('index.html', p)
  history.resetNode('index.html', strong)
  assert.equal(project.text('index.html'), html)
  assert.throws(() => history.text('index.html', p, 0, 'stale', 'oops'))
})

test('responsive source edits, independent sides and grouped history survive export', () => {
  const { project, html, css, id, history } = fixture()
  const rules = sourceRules(project, 'index.html'), p = id('p')
  const media = rules.find(r => r.conditions.length)!
  const matches = [{ id: media.id, depth: 0, selectorIndex: 0 }]
  const side = suggestedTarget(project, 'index.html', p, rules, matches, 'padding-left', true)
  assert.deepEqual(side.target, media.target)
  history.batch('index.html', p, 'drag', [
    { ...side, prop: 'padding-left', value: '2rem' },
    { target: media.target, prop: 'width', value: '85%' },
  ])
  assert.match(project.text('site.css')!, /width: 85%; padding: 1rem; padding-left: 2rem/)
  const base = rules.find(r => !r.conditions.length)!
  for (const [prop, value] of [['color','#123456'], ['display','flex'], ['grid-template-columns','2fr 1fr'], ['opacity','.5'], ['border-radius','8px']])
    history.change('index.html', p, base.target, prop, value)
  assert.deepEqual(declaration(project, 'index.html', base.target, 'color'), { value: '#123456', important: false })
  history.text('index.html', id('strong'), 0, 'world', 'earth')
  const exported = unzipSync(exportProject(project)), original = unzipSync(exportProject(project, true))
  assert.match(decode(exported['index.html']), /<strong>earth<\/strong>/)
  assert.match(decode(exported['site.css']), /padding-left: 2rem/)
  assert.equal(decode(original['index.html']), html)
  assert.equal(decode(original['site.css']), css)
  assert.deepEqual(exported['image.bin'], new Uint8Array([0, 255]))
  for (let i = 0; i < 7; i++) history.undo()
  assert.equal(project.text('site.css'), css)
  assert.equal(project.text('index.html'), html)
})

test('bridge rejects unknown nodes, unsafe manipulation and oversized text', () => {
  const nodes = new Set(['3']), rules = new Set<string>()
  const read = (m: object) => readMessage({ token: 't', ...m }, 't', rules, nodes)
  assert.equal(read({ type: 'textCommit', node: '4', run: 0, before: '', after: 'x' }), undefined)
  assert.equal(read({ type: 'textCommit', node: '3', run: 0, before: '', after: 'x'.repeat(100001) }), undefined)
  assert.equal(read({ type: 'manipCommit', node: '3', values: { position: 'absolute' } }), undefined)
  assert.equal(read({ type: 'manipCommit', node: '3', values: { width: '-2px' } }), undefined)
  assert.equal(read({ type: 'manipCommit', node: '3', values: { width: '50%' } })?.type, 'manipCommit')
})

test('editing a longhand after a shorthand respects cascade and reset restores order', () => {
  const html = '<link rel="stylesheet" href="site.css"><p>Text</p>'
  const css = 'p { padding-left: 2px; /* keep */ padding: 8px; color: red; }'
  const project = new Project(new Map([['index.html', encode(html)], ['site.css', encode(css)]]))
  const target = sourceRules(project, 'index.html')[0].target, history = new EditHistory(project)
  history.change('index.html', '1', target, 'padding-left', '12px')
  const changed = project.text('site.css')!
  assert.ok(changed.indexOf('padding-left') > changed.indexOf('padding:'))
  assert.equal((changed.match(/padding-left/g) ?? []).length, 1)
  history.reset('index.html', target, 'padding-left')
  assert.equal(project.text('site.css'), css)
})

test('editing rejects invalid UTF-8 instead of replacing source bytes', () => {
  const html = new Uint8Array([...encode('<p>'), 0xff, ...encode('</p>')])
  const project = new Project(new Map([['index.html', html]]))
  const history = new EditHistory(project)
  assert.throws(() => history.change('index.html', '0', { inline: '0' }, 'color', 'red'), /UTF-8/)
  assert.deepEqual(project.read('index.html'), html)
  assert.equal(history.canUndo, false)
})
