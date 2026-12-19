import { useState, useEffect, useRef } from 'react'
import { properties, declaration, suggestedTarget, type SourceRule, type Target } from './editing'
import { Project } from './project'
import { EditHistory } from './history'
import type { Selection } from './bridge'
import { BoxModel } from './BoxModel'

function colorHex(value: string) {
  const match = value.match(/^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/)
  return match ? '#' + match.slice(1, 4).map(n => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('') :
    /^#[\da-f]{6}$/i.test(value) ? value : '#000000'
}

function Field({ prop, computed, editable, important, modified, onChange, onReset, children }: {
  prop: string; computed: string; editable: string; important: boolean; modified: boolean; onChange: (value: string, priority?: boolean) => void; onReset: () => void; children: React.ReactNode
}) {
  const [draft, setDraft] = useState(editable)
  const focused = useRef(false)
  useEffect(() => { if (!focused.current) setDraft(editable) }, [editable])
  const color = ['color','background-color','border-color'].includes(prop)
  return <div className={'property-field' + (modified ? ' modified' : '')}>
    <div className="property-label"><label>{prop}</label>{modified && <button title="Reset property" aria-label={'Reset ' + prop} onClick={onReset}>↺</button>}</div>
    <div className="property-input">
      {color && <input type="color" aria-label={prop + ' picker'} value={colorHex(computed)} onChange={e => { setDraft(e.target.value); onChange(e.target.value) }}/>}
      <input aria-label={prop} value={draft} onFocus={() => { focused.current = true }} onBlur={() => { focused.current = false; setDraft(editable) }}
        onChange={e => { const value = e.target.value; setDraft(value); if (value && CSS.supports(prop, value)) onChange(value) }}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}/>
    </div>
    <small>Computed: {computed || '—'}</small>
    <label className="priority"><input type="checkbox" checked={important} onChange={e => { if (CSS.supports(prop, editable)) onChange(editable, e.target.checked) }}/> !important</label>
    {children}
  </div>
}

export function Inspector({ project, entry, selection, rules, history, change, batch, reset, resetNode }: {
  project: Project; entry: string; selection: Selection | null; rules: SourceRule[]; history: EditHistory | null
  change: (target: Target, prop: string, value: string, priority?: boolean) => void
  batch: (changes: { target: Target; prop: string; value: string; important?: boolean }[]) => void
  reset: (target: Target, prop: string) => void; resetNode: () => void
}) {
  const [targets, setTargets] = useState<Record<string, string>>({})
  if (!selection || !history) return <><div className="inspector-head">Inspector</div><p className="panel-note">Select an element in the canvas or hierarchy.</p></>
  const byId = new Map(rules.map(rule => [rule.id, rule]))
  const matches = selection.matches.flatMap(m => { const rule = byId.get(m.id); return rule ? [{ ...rule, depth: m.depth }] : [] })
    .filter((m, i, all) => all.findIndex(other => other.id === m.id) === i)
  const suggest = (prop: string) => suggestedTarget(project, entry, selection.id, rules, selection.matches, prop, selection.complete)
  return <>
    <div className="inspector-head">Inspector</div>
    <div className="element-info"><strong>{selection.tag}</strong>{selection.name && <span>#{selection.name}</span>}
      {selection.classes.split(/\s+/).filter(Boolean).map(c => <span key={c}>.{c}</span>)}
      <button onClick={resetNode} disabled={!history.hasNode(entry, selection.id)}>Reset element</button>
    </div>
    {!selection.complete && <p className="panel-note">Rule matching reached its limit. Inline edits remain available.</p>}
    <p className="panel-note">Rule edits affect all matching elements. Complex cascades default to inline styles.</p>
    <details className="inspector-group" open><summary>Box model</summary>
      <BoxModel selection={selection} change={(prop, value, linked) => {
        const props = linked ? ['top','right','bottom','left'].map(side => prop.replace(/top|right|bottom|left/, side)) : [prop]
        batch(props.map(p => ({ ...suggest(p), prop: p, value })))
      }}/>
    </details>
    {Object.entries(properties).filter(([section]) => section !== 'Spacing').map(([section, props], index) => <details className="inspector-group" key={section} open={index < 2}>
      <summary>{section}</summary>
      <div className="fields">{props.map(prop => {
        const inline: Target = { inline: selection.id }
        const suggestion = suggest(prop)
        const preferred = 'inline' in suggestion.target ? 'inline' : JSON.stringify(suggestion.target)
        const choice = targets[prop] ?? preferred
        const rule = matches.find(m => m.id === choice)
        const target = rule?.target ?? inline
        const decl = declaration(project, entry, target, prop)
        const fallback = choice === preferred ? suggestion.important : undefined
        return <Field key={prop + ':' + choice} prop={prop} computed={prop === 'background-image' ? (selection.values[prop] === 'none' ? 'none' : 'Image') : selection.values[prop] ?? ''}
          editable={decl?.value ?? (prop === 'background-image' ? 'none' : selection.values[prop] ?? '')}
          important={!!(decl?.important ?? fallback)} modified={history.changed(entry, target, prop)} onChange={(value, priority) => change(target, prop, value, priority ?? decl?.important ?? fallback)} onReset={() => reset(target, prop)}>
          {prop === 'background-image' && <select aria-label="Local background image" value="" onChange={e => change(target, prop, e.target.value, fallback)}>
            <option value="" disabled>Choose local image</option><option value="none">None</option>
            {project.paths().filter(p => /\.(png|jpe?g|gif|webp|avif|svg|ico)$/i.test(p)).map(path => {
              const root = project.root(), relative = root && path.startsWith(root + '/') ? path.slice(root.length + 1) : path
              const value = 'url("/' + relative.split('/').map(encodeURIComponent).join('/') + '")'
              return <option key={path} value={value}>{path}</option>
            })}
          </select>}
          <select title="Rule edits affect every element matching the selector. Complex cascades default to inline." aria-label={prop + ' source'} value={choice} onChange={e => setTargets(t => ({ ...t, [prop]: e.target.value }))}>
            <option value="inline">Inline style</option>
            {matches.map(m => <option key={m.id + ':' + m.depth} value={m.id}>
              {m.depth ? 'Ancestor · ' : ''}{m.selector} · {'file' in m.target ? m.target.file : ''}
              {m.conditions.some(c => c.kind === 'media') ? ' · @media ' + m.conditions.filter(c => c.kind === 'media').map(c => c.value).join(' / ') : ''}
            </option>)}
          </select>
        </Field>
      })}</div>
    </details>)}
  </>
}
