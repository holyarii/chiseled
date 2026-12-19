import { parse as parseHtml, type DefaultTreeAdapterTypes as Html } from 'parse5'
import postcss, { type Rule, type Declaration, type AnyNode } from 'postcss'
import selectorParser from 'postcss-selector-parser'
import { selectorSpecificity, compare } from '@csstools/selector-specificity'
import { Project, resolvePath } from './project.ts'

export const properties = {
  Typography: ['font-family','font-size','font-weight','line-height','letter-spacing','text-align','text-decoration','text-transform','color'],
  Dimensions: ['width','height','min-width','min-height','max-width','max-height','box-sizing'],
  Spacing: ['margin-top','margin-right','margin-bottom','margin-left','padding-top','padding-right','padding-bottom','padding-left'],
  Borders: ['border-width','border-style','border-color','border-radius','border-top-left-radius','border-top-right-radius','border-bottom-right-radius','border-bottom-left-radius'],
  Background: ['background-color','background-image','background-position','background-size','background-repeat'],
  Layout: ['display','position','top','right','bottom','left','flex-direction','flex-wrap','flex-grow','flex-shrink','grid-template-columns','grid-template-rows','gap','align-items','align-self','justify-content','overflow','z-index'],
  Effects: ['opacity','box-shadow','text-shadow','transform','filter'],
} as const
export const propertyNames: string[] = [...Object.values(properties).flat(), 'padding', 'margin',
  ...['top','right','bottom','left'].map(side => 'border-' + side + '-width')]
export type Target = { file: string; block: number | null; rule: number } | { inline: string }
export type SourceRule = { id: string; target: Target; selector: string; selectors: string[]; specificity: { a: number; b: number; c: number }[];
  conditions: { kind: string; value: string }[]; declarations: string[]; important: string[] }
export type HtmlNode = { id: string; node: Html.Element }

export function htmlNodes(source: string) {
  const tree = parseHtml(source, { sourceCodeLocationInfo: true })
  const nodes: HtmlNode[] = []
  function visit(node: Html.Node) {
    if ('tagName' in node && node.tagName !== 'br' && node.sourceCodeLocation?.startTag) nodes.push({ id: String(nodes.length), node })
    if ('childNodes' in node) node.childNodes.forEach(visit)
  }
  visit(tree)
  return nodes
}
export function annotate(source: string, attribute: string) {
  const inserts = htmlNodes(source).flatMap(({ id, node }) => {
    const tag = node.sourceCodeLocation?.startTag
    if (!tag) return []
    let at = tag.endOffset - 1
    if (source[at - 1] === '/') at--
    return [{ at, text: ' ' + attribute + '="' + id + '"' }]
  }).sort((a, b) => b.at - a.at)
  for (const { at, text } of inserts) source = source.slice(0, at) + text + source.slice(at)
  return source
}
function blocks(source: string) {
  return htmlNodes(source).filter(({ node }) => node.tagName === 'style').flatMap(({ node }) => {
    const loc = node.sourceCodeLocation
    return loc?.startTag && loc.endTag ? [{ start: loc.startTag.endOffset, end: loc.endTag.startOffset }] : []
  })
}
function ruleList(root: ReturnType<typeof postcss.parse>) {
  const rules: Rule[] = []
  root.walkRules(rule => { rules.push(rule) })
  return rules
}
function parseStyle(text: string) { return postcss.parse(text, { from: undefined }) }
function effective(nodes: readonly import('postcss').ChildNode[] | undefined, prop: string) {
  const matches = nodes?.filter((n): n is Declaration => n.type === 'decl' && n.prop.toLowerCase() === prop) ?? []
  return matches.filter(n => n.important).at(-1) ?? matches.at(-1)
}
function sourceText(project: Project, target: Exclude<Target, { inline: string }>, original = false) {
  const source = project.text(target.file, original)
  if (source === undefined) throw new Error('Source file is missing.')
  const block = target.block === null ? undefined : blocks(source)[target.block]
  if (target.block !== null && !block) throw new Error('Stylesheet block is missing.')
  return { source, block, css: block ? source.slice(block.start, block.end) : source }
}
export function sourceRules(project: Project, entry: string): SourceRule[] {
  const result: SourceRule[] = [], visited = new Set<string>(), root = project.root()
  function collect(file: string, block: number | null, css: string, depth: number, inherited: SourceRule['conditions'] = []) {
    if (depth > 12 || result.length > 10000) return
    const key = JSON.stringify([file, block])
    if (visited.has(key)) return
    visited.add(key)
    let parsed: ReturnType<typeof postcss.parse>
    try { parsed = parseStyle(css) } catch { return }
    parsed.walkAtRules('import', at => {
      const match = at.params.match(/^(?:url\(\s*['"]?([^'")]+)['"]?\s*\)|['"]([^'"]+)['"])/i)
      const path = match && resolvePath(file, (match[1] || match[2]).trim(), root)
      const condition = match ? at.params.slice(match[0].length).trim() : ''
      // Complex import qualifiers cannot be mapped confidently.
      if (path && /\.css$/i.test(path) && !/^(?:layer|supports)\b/i.test(condition))
        collect(path, null, project.text(path) ?? '', depth + 1, condition ? [...inherited, { kind: 'media', value: condition }] : inherited)
    })
    for (const [index, rule] of ruleList(parsed).entries()) {
      if (result.length >= 10000) break
      if (rule.selector.length > 4096) continue
      if (rule.parent?.type === 'rule' || rule.nodes.some(n => n.type === 'rule' || n.type === 'atrule')) continue
      const conditions: SourceRule['conditions'] = [...inherited]
      let parent: AnyNode | undefined = rule.parent
      let supported = true
      while (parent && parent.type !== 'root') {
        if (parent.type !== 'atrule' || !['media','supports','layer'].includes(parent.name.toLowerCase())) { supported = false; break }
        conditions.unshift({ kind: parent.name.toLowerCase(), value: parent.params })
        parent = parent.parent
      }
      if (!supported) continue
      let selectors: { selector: string; weight: ReturnType<typeof selectorSpecificity> }[]
      try {
        selectors = selectorParser().astSync(rule.selector).nodes.map(node => ({ selector: node.toString(), weight: selectorSpecificity(node) }))
          .sort((a, b) => compare(b.weight, a.weight))
        if (selectors.length > 1000) continue
      } catch { continue }
      const target = { file, block, rule: index }
      const declarations = rule.nodes.filter((n): n is Declaration => n.type === 'decl')
      result.push({ id: JSON.stringify(target), target, selector: rule.selector, conditions,
        selectors: selectors.map(s => s.selector), specificity: selectors.map(s => s.weight),
        declarations: declarations.map(n => n.prop.toLowerCase()), important: declarations.filter(n => n.important).map(n => n.prop.toLowerCase()) })
    }
  }
  const html = project.text(entry) ?? '', styleBlocks = blocks(html)
  let blockIndex = 0
  for (const { node } of htmlNodes(html)) {
    if (node.tagName === 'style') {
      const block = styleBlocks[blockIndex]
      const media = node.attrs.find(a => a.name === 'media')?.value
      if (block) collect(entry, blockIndex++, html.slice(block.start, block.end), 0, media ? [{ kind: 'media', value: media }] : [])
    }
    if (node.tagName === 'link') {
      const attr = (name: string) => node.attrs.find(a => a.name === name)?.value ?? ''
      if (!attr('rel').toLowerCase().split(/\s+/).includes('stylesheet')) continue
      const path = resolvePath(entry, attr('href'), root)
      const media = attr('media')
      if (path && /\.css$/i.test(path) && !node.attrs.some(a => a.name === 'disabled'))
        collect(path, null, project.text(path) ?? '', 0, media ? [{ kind: 'media', value: media }] : [])
    }
  }
  return result
}
function inlineNode(source: string, id: string) {
  const node = htmlNodes(source).find(n => n.id === id)?.node
  const tag = node?.sourceCodeLocation?.startTag
  if (!node || !tag) throw new Error('Element no longer has a source location.')
  return { tag, style: node.attrs.find(a => a.name === 'style')?.value ?? '', location: node.sourceCodeLocation?.attrs?.style }
}
const declarationCache = new WeakMap<Project, { version: number; targets: Map<string, Map<string, { value: string; important: boolean }>> }>()
export function declaration(project: Project, entry: string, target: Target, prop: string, original = false) {
  try {
    let cache = declarationCache.get(project)
    if (!cache || cache.version !== project.version) {
      cache = { version: project.version, targets: new Map() }; declarationCache.set(project, cache)
    }
    const key = JSON.stringify([entry, target, original])
    let values = cache.targets.get(key)
    if (values) return values.get(prop)
    let nodes
    if ('inline' in target) nodes = parseStyle(inlineNode(project.text(entry, original) ?? '', target.inline).style).nodes
    else nodes = ruleList(parseStyle(sourceText(project, target, original).css))[target.rule]?.nodes ?? []
    values = new Map()
    for (const n of nodes) if (n.type === 'decl') {
      const name = n.prop.toLowerCase(), previous = values.get(name)
      if (!previous?.important || n.important) values.set(name, { value: n.value, important: !!n.important })
    }
    cache.targets.set(key, values)
    return values.get(prop)
  } catch { return undefined }
}
export function shorthandsFor(prop: string) {
  return ['all', ...(prop.startsWith('font-') || prop === 'line-height' ? ['font'] : []),
    ...(prop.startsWith('background-') ? ['background'] : []),
    ...(/^(margin|padding)-(top|right|bottom|left)$/.test(prop) ? [prop.split('-')[0]] : []),
    ...(/^border-(top|bottom)-(left|right)-radius$/.test(prop) ? ['border-radius'] : []),
    ...(/^border-(top|right|bottom|left)-width$/.test(prop) ? ['border-width'] : []),
    ...(prop.startsWith('border-') ? ['border', ...(prop === 'border-radius' ? [] : ['border-top','border-right','border-bottom','border-left'])] : []),
    ...(prop.startsWith('padding') || prop.startsWith('margin') || prop.startsWith('border-') ? [prop + '-top', prop + '-right', prop + '-bottom', prop + '-left'] : []),
    ...(['flex-grow','flex-shrink'].includes(prop) ? ['flex'] : []),
    ...(['flex-direction','flex-wrap'].includes(prop) ? ['flex-flow'] : []),
    ...(prop.startsWith('grid-template-') ? ['grid','grid-template'] : [])]
}
export function preferredRule(rules: SourceRule[], matches: { id: string; depth: number; selectorIndex: number }[],
  prop: string, inline: { value: string; important: boolean } | undefined, inlineShorthand = false): string {
  if (inlineShorthand) return 'inline'
  const direct = matches.filter(m => !m.depth).flatMap(m => {
    const order = rules.findIndex(r => r.id === m.id), rule = rules[order]
    return rule && rule.specificity[m.selectorIndex] ? [{ rule, order, weight: rule.specificity[m.selectorIndex] }] : []
  })
  const shorthands = shorthandsFor(prop)
  if (direct.some(({ rule }) => rule.declarations.some(p => shorthands.includes(p)) ||
    rule.declarations.includes(prop) && rule.conditions.some(c => c.kind === 'layer'))) return 'inline'
  const candidates = direct.filter(({ rule }) => rule.declarations.includes(prop))
  candidates.sort((a, b) => Number(b.rule.important.includes(prop)) - Number(a.rule.important.includes(prop)) ||
    b.weight.a - a.weight.a || b.weight.b - a.weight.b || b.weight.c - a.weight.c || b.order - a.order)
  const winner = candidates[0]?.rule
  if (!winner || inline && (inline.important || !winner.important.includes(prop))) return 'inline'
  return winner.id
}
export function suggestedTarget(project: Project, entry: string, node: string, rules: SourceRule[],
  matches: { id: string; depth: number; selectorIndex: number }[], prop: string, complete: boolean): { target: Target; important?: boolean } {
  const inline: Target = { inline: node }
  const exact = declaration(project, entry, inline, prop)
  const shorthand = shorthandsFor(prop).filter(p => p !== 'all')
  const inlineShort = shorthand.map(p => declaration(project, entry, inline, p)).find(Boolean)
  if (!complete) return { target: inline, important: exact?.important ?? inlineShort?.important }
  const candidates = matches.filter(m => !m.depth).flatMap(m => {
    const order = rules.findIndex(r => r.id === m.id), rule = rules[order], weight = rule?.specificity[m.selectorIndex]
    if (!rule || !weight) return []
    const affected = rule.declarations.filter(p => p === prop || shorthand.includes(p) || p === 'all')
    if (!affected.length) return []
    return [{ rule, order, weight, important: affected.some(p => rule.important.includes(p)) }]
  })
  if (candidates.some(c => c.rule.conditions.some(x => x.kind === 'layer'))) return { target: inline, important: exact?.important ?? inlineShort?.important }
  candidates.sort((a, b) => Number(b.important) - Number(a.important) ||
    b.weight.a - a.weight.a || b.weight.b - a.weight.b || b.weight.c - a.weight.c || b.order - a.order)
  const winner = candidates[0], inlineImportant = exact?.important ?? inlineShort?.important
  if (!winner) {
    const direct = matches.filter(m => !m.depth).map(m => rules.find(r => r.id === m.id)).filter((r): r is SourceRule => !!r)
    if (!exact && !inlineShort && direct.length === 1 && !direct[0].conditions.some(c => c.kind === 'layer'))
      return { target: direct[0].target }
    return { target: inline, important: inlineImportant }
  }
  if ((exact || inlineShort) && (inlineImportant || !winner.important))
    return { target: inline, important: inlineImportant }
  return { target: winner.rule.target, important: winner.important }
}
export function editDeclaration(project: Project, entry: string, target: Target, prop: string, value: string | undefined, important = false, reset = false) {
  if (!propertyNames.includes(prop)) throw new Error('Unsupported property.')
  if (value !== undefined && (!value.trim() || /[{};<>\x00-\x1f]/.test(value) || /\/\*/.test(value))) throw new Error('Invalid CSS value.')
  const file = 'inline' in target ? entry : target.file
  if (value !== undefined && prop === 'background-image' && value !== 'none') {
    const ref = value.match(/^url\(\s*["']([^"']+)["']\s*\)$/i)?.[1]
    const path = ref && resolvePath(file, ref, project.root())
    if (!path || !/\.(?:png|jpe?g|gif|webp|avif|svg|ico)$/i.test(path) || !project.read(path))
      throw new Error('Choose a local project image or none.')
  }
  if (value !== undefined && prop === 'filter' && /url\s*\(/i.test(value)) throw new Error('Filter URLs are unsupported.')
  let source = project.source(file)
  const update = (container: ReturnType<typeof postcss.parse> | Rule, original?: ReturnType<typeof postcss.parse> | Rule) => {
    const existing = effective(container.nodes, prop)
    if (value === undefined) { if (existing) existing.remove(); return }
    // Parse the value in isolation to reject syntax that could introduce another declaration.
    const check = parseStyle(prop + ':' + value)
    if (check.nodes.length !== 1 || check.first?.type !== 'decl' || check.first.prop !== prop) throw new Error('Invalid CSS value.')
    if (existing) {
      existing.value = value; existing.important = important
      const conflicts = (n: import('postcss').ChildNode) => n.type === 'decl' &&
        shorthandsFor(prop).includes(n.prop.toLowerCase()) && !!n.important === important
      const later = container.nodes.slice(container.nodes.indexOf(existing) + 1).filter(conflicts).at(-1)
      if (later && !reset) container.insertAfter(later, existing)
      if (reset && original) {
        const old = effective(original.nodes, prop)
        const next = old && original.nodes.slice(original.nodes.indexOf(old) + 1).find(conflicts)
        const following = next && original.nodes.slice(original.nodes.indexOf(old!) + 1)
        const current = following?.flatMap(next => container.nodes.filter(n => n !== existing &&
          (n.type === 'decl' && next.type === 'decl' && n.prop === next.prop ||
            n.type === 'comment' && next.type === 'comment' && n.text === next.text))).at(0)
        if (current && container.nodes.indexOf(current) < container.nodes.indexOf(existing)) container.insertBefore(current, existing)
      }
    }
    else container.append(postcss.decl({ prop, value, important }))
  }
  if ('inline' in target) {
    const { tag, style, location } = inlineNode(source, target.inline)
    const originalSource = project.text(entry, true)!
    const originalNode = inlineNode(originalSource, target.inline)
    const parsed = parseStyle(style); update(parsed, reset ? parseStyle(originalNode.style) : undefined)
    const text = parsed.toString().replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
    const restored = parsed.toString() === originalNode.style
    const attr = restored && originalNode.location ? originalSource.slice(originalNode.location.startOffset, originalNode.location.endOffset) :
      text ? 'style="' + text + '"' : ''
    if (location) {
      let start = location.startOffset
      if (!attr && !originalNode.location && source[start - 1] === ' ') start--
      source = source.slice(0, start) + attr + source.slice(location.endOffset)
    }
    else if (attr) {
      let at = tag.endOffset - 1
      if (source[at - 1] === '/') at--
      source = source.slice(0, at) + ' ' + attr + source.slice(at)
    }
  } else {
    const { block, css } = sourceText(project, target)
    const parsed = parseStyle(css), rule = ruleList(parsed)[target.rule]
    if (!rule) throw new Error('CSS rule no longer exists.')
    const originalRule = reset ? ruleList(parseStyle(sourceText(project, target, true).css))[target.rule] : undefined
    update(rule, originalRule)
    const output = (css.startsWith('\ufeff') && !parsed.toString().startsWith('\ufeff') ? '\ufeff' : '') + parsed.toString()
    source = block ? source.slice(0, block.start) + output + source.slice(block.end) : output
  }
  project.update(file, new TextEncoder().encode(source))
}
