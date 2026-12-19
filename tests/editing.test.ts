import test from 'node:test'
import assert from 'node:assert/strict'
import { Project } from '../src/project.ts'
import { annotate, declaration, editDeclaration, preferredRule, sourceRules } from '../src/editing.ts'
import { EditHistory } from '../src/history.ts'

const encode = (s: string) => new TextEncoder().encode(s)
function fixture() {
  const html = '<!doctype html><html><head><link rel="stylesheet" href="site.css"><style>p { margin: 0 }</style></head><body><main><h1 style=\'color: red\'>Title</h1><p>Text</p></main></body></html>'
  const css = '@media (min-width: 700px) { h1 { font-size: 32px; color: blue !important; color: green } }\nmain { display: flex }'
  return { html, css, project: new Project(new Map([['index.html', encode(html)], ['site.css', encode(css)]])) }
}

test('maps selectors, conditions and inline attributes without changing unrelated source', () => {
  const { project, html, css } = fixture()
  const annotated = annotate(html, 'data-test')
  const id = annotated.match(/<h1[^>]*data-test="(\d+)"/)![1]
  const rules = sourceRules(project, 'index.html')
  const heading = rules.find(r => r.selector === 'h1')!
  assert.deepEqual(heading.conditions, [{ kind: 'media', value: '(min-width: 700px)' }])
  assert.deepEqual(declaration(project, 'index.html', heading.target, 'color'), { value: 'blue', important: true })
  editDeclaration(project, 'index.html', heading.target, 'font-size', '48px')
  assert.equal(project.text('index.html'), html)
  assert.equal(project.text('site.css'), css.replace('32px', '48px'))
  editDeclaration(project, 'index.html', { inline: id }, 'color', 'purple')
  assert.match(project.text('index.html')!, /color: purple/)
  assert.equal(project.text('index.html', true), html)
  assert.throws(() => editDeclaration(project, 'index.html', heading.target, 'color', 'red; } body {'))
})

test('resolves specificity, important declarations and inline precedence', () => {
  const project = new Project(new Map([
    ['index.html', encode('<link rel="stylesheet" href="site.css"><h1 id="hero" class="title">Hi</h1>')],
    ['site.css', encode('h1, #hero { color: red } .title { color: blue } h1 { font-size: 20px !important }')],
  ]))
  const rules = sourceRules(project, 'index.html')
  const matches = rules.map(r => ({ id: r.id, depth: 0, selectorIndex: 0 }))
  assert.equal(preferredRule(rules, matches, 'color', undefined), rules[0].id)
  assert.equal(preferredRule(rules, matches, 'color', { value: 'green', important: false }), 'inline')
  assert.equal(preferredRule(rules, matches, 'font-size', { value: '12px', important: false }), rules[2].id)
  assert.equal(preferredRule(rules, matches, 'font-size', { value: '12px', important: true }), 'inline')
})

test('groups edits, resets inline source exactly, and restores history across files', () => {
  const { project, html, css } = fixture()
  const annotated = annotate(html, 'data-test')
  const id = annotated.match(/<h1[^>]*data-test="(\d+)"/)![1]
  const history = new EditHistory(project)
  const rule = sourceRules(project, 'index.html').find(r => r.selector === 'h1')!.target
  history.change('index.html', id, { inline: id }, 'color', 'purple')
  history.change('index.html', id, { inline: id }, 'color', 'orange')
  history.change('index.html', id, rule, 'font-size', '40px')
  history.undo()
  assert.equal(project.text('site.css'), css)
  history.undo()
  assert.equal(project.text('index.html'), html)
  assert.equal(history.canUndo, false)
  history.redo()
  assert.match(project.text('index.html')!, /orange/)
  history.resetNode('index.html', id)
  assert.equal(project.text('index.html'), html)
  assert.deepEqual(project.modified(), [])
})

test('removing a newly added inline declaration restores the original tag', () => {
  const { project, html } = fixture()
  const id = annotate(html, 'data-test').match(/<main[^>]*data-test="(\d+)"/)![1]
  const history = new EditHistory(project)
  history.change('index.html', id, { inline: id }, 'padding', '12px')
  history.reset('index.html', { inline: id }, 'padding')
  assert.equal(project.text('index.html'), html)
})

test('resetting an added stylesheet property restores the original file', () => {
  const { project, css } = fixture()
  const target = sourceRules(project, 'index.html').find(r => r.selector === 'main')!.target
  const history = new EditHistory(project)
  history.change('index.html', '5', target, 'padding', '12px')
  history.reset('index.html', target, 'padding')
  assert.equal(project.text('site.css'), css)
})
