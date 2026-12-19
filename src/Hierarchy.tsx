import { useEffect, useRef } from 'react'
import { ChevronRight, ChevronDown } from 'lucide-react'
import type { TreeItem } from './bridge'

export function Hierarchy({ tree, selected, expanded, toggle, select }: {
  tree: TreeItem[]; selected: string | null; expanded: Set<string>; toggle: (id: string) => void; select: (id: string) => void
}) {
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (selected) panel.current?.querySelector('[data-row="' + selected + '"]')?.scrollIntoView({ block: 'nearest' })
  }, [selected, expanded])
  const children = new Map<string | null, TreeItem[]>()
  for (const node of tree) children.set(node.parent, [...(children.get(node.parent) ?? []), node])
  const rows: { node: TreeItem; depth: number }[] = []
  const stack = (children.get(null) ?? []).map(node => ({ node, depth: 0 })).reverse()
  while (stack.length) {
    const row = stack.pop()!; rows.push(row)
    if (expanded.has(row.node.id)) {
      for (const child of [...(children.get(row.node.id) ?? [])].reverse()) stack.push({ node: child, depth: row.depth + 1 })
    }
  }
  return <div ref={panel} className="hierarchy">
    {!tree.length && <p>Import a page to inspect its elements.</p>}
    {rows.map(({ node, depth }) => <div key={node.id} data-row={node.id} className={'tree-row' + (selected === node.id ? ' current' : '')}
      style={{ paddingLeft: 4 + Math.min(depth, 24) * 12 }}>
      <button aria-label={(expanded.has(node.id) ? 'Collapse ' : 'Expand ') + node.tag} disabled={!children.has(node.id)} onClick={() => toggle(node.id)}>
        {expanded.has(node.id) ? <ChevronDown size={13}/> : <ChevronRight size={13}/>}
      </button>
      <button className="tree-label" onClick={() => select(node.id)}>{node.tag}{node.name && '#' + node.name}{node.classes.split(/\s+/).filter(Boolean).map(c => '.' + c).join('')}</button>
    </div>)}
  </div>
}
