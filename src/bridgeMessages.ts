import type { Selection, TreeItem } from './bridge'
import { propertyNames } from './editing.ts'

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const id = (v: unknown): v is string => typeof v === 'string' && /^\d{1,8}$/.test(v)
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max

export function readMessage(data: unknown, token: string, ruleIds: Set<string>, nodeIds: Set<string>) {
  if (!record(data) || data.token !== token) return
  if (data.type === 'ready' || data.type === 'undo' || data.type === 'redo') return { type: data.type } as const
  if (data.type === 'scroll' && typeof data.x === 'number' && typeof data.y === 'number' &&
    Number.isFinite(data.x) && Number.isFinite(data.y) && Math.abs(data.x) < 1e8 && Math.abs(data.y) < 1e8)
    return { type: 'scroll', scroll: [data.x, data.y] } as const
  if (data.type === 'textCommit' && id(data.node) && nodeIds.has(data.node) &&
    typeof data.run === 'number' && Number.isInteger(data.run) && data.run >= 0 && data.run < 10000 &&
    text(data.before, 100000) && text(data.after, 100000))
    return { type: 'textCommit', node: data.node, run: data.run, before: data.before, after: data.after } as const
  if (data.type === 'manipCommit' && id(data.node) && nodeIds.has(data.node) && record(data.values)) {
    const values: Record<string, string> = {}
    for (const [prop, value] of Object.entries(data.values)) {
      if (!['width','height','left','top'].includes(prop) || typeof value !== 'string' ||
        !/^-?\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw)$/.test(value) || Math.abs(parseFloat(value)) > 100000 ||
        ['width','height'].includes(prop) && parseFloat(value) < 0) return
      values[prop] = value
    }
    if (Object.keys(values).length) return { type: 'manipCommit', node: data.node, values } as const
  }
  if (data.type === 'patchFailed') return { type: 'patchFailed' } as const
  if (data.type === 'tree' && Array.isArray(data.tree) && data.tree.length <= 5000) {
    const tree: TreeItem[] = [], seen = new Set<string>()
    for (const n of data.tree) {
      if (!record(n) || !id(n.id) || seen.has(n.id) || n.parent !== null && (!id(n.parent) || !seen.has(n.parent)) ||
        !text(n.tag, 100) || !text(n.name, 200) || !text(n.classes, 300)) return
      seen.add(n.id); tree.push({ id: n.id, parent: n.parent as string | null, tag: n.tag, name: n.name, classes: n.classes })
    }
    return { type: 'tree', tree } as const
  }
  if (data.type === 'selection') {
    if (data.selection === null) return { type: 'selection', selection: null } as const
    const s = data.selection
    if (!record(s) || !id(s.id) || !nodeIds.has(s.id) || !text(s.tag, 100) || !text(s.name, 200) || !text(s.classes, 300) ||
      typeof s.complete !== 'boolean' || !record(s.values) || !Array.isArray(s.matches) || s.matches.length > 20000) return
    const values: Record<string, string> = {}
    for (const prop of propertyNames) if (text(s.values[prop], 4096)) values[prop] = s.values[prop]
    const matches: Selection['matches'] = []
    for (const m of s.matches) {
      if (!record(m) || !text(m.id, 4096) || !ruleIds.has(m.id) || typeof m.depth !== 'number' ||
        !Number.isInteger(m.depth) || m.depth < 0 || m.depth >= 64 || typeof m.selectorIndex !== 'number' ||
        !Number.isInteger(m.selectorIndex) || m.selectorIndex < 0 || m.selectorIndex >= 1000) return
      matches.push({ id: m.id, depth: m.depth, selectorIndex: m.selectorIndex })
    }
    return { type: 'selection', selection: { id: s.id, tag: s.tag, name: s.name, classes: s.classes, complete: s.complete, values, matches } } as const
  }
}
