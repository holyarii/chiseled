import test from 'node:test'
import assert from 'node:assert/strict'
import { readMessage } from '../src/bridgeMessages.ts'

test('rejects invalid bridge messages and unknown nodes or rules', () => {
  const rules = new Set(['rule']), nodes = new Set(['1'])
  const read = (data: unknown) => readMessage(data, 'token', rules, nodes)
  const selection = { id: '1', tag: 'h1', name: '', classes: '', complete: true, values: { color: 'red' },
    matches: [{ id: 'rule', depth: 0, selectorIndex: 0 }] }
  assert.equal(read({ token: 'wrong', type: 'ready' }), undefined)
  assert.equal(read({ token: 'token', type: 'eval', code: 'anything' }), undefined)
  assert.equal(read({ token: 'token', type: 'selection', selection: { ...selection, id: '2' } }), undefined)
  assert.equal(read({ token: 'token', type: 'selection', selection: { ...selection, matches: [{ id: 'other', depth: 0, selectorIndex: 0 }] } }), undefined)
  assert.equal(read({ token: 'token', type: 'scroll', x: Infinity, y: 0 }), undefined)
  assert.equal(read({ token: 'token', type: 'tree', tree: [{ id: '1', parent: '1', tag: 'p', name: '', classes: '' }] }), undefined)
  assert.equal(read({ token: 'token', type: 'selection', selection })?.type, 'selection')
})
