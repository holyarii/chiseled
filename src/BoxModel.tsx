import { useState, useEffect, useRef } from 'react'
import type { Selection } from './bridge'

const sides = ['top','right','bottom','left'] as const
type Side = typeof sides[number]
type Kind = 'margin' | 'padding' | 'border'
const property = (kind: Kind, side: Side) => kind === 'border' ? 'border-' + side + '-width' : kind + '-' + side

export function BoxModel({ selection, change }: {
  selection: Selection; change: (prop: string, value: string, linked: boolean) => void
}) {
  const [linked, setLinked] = useState(false)
  const [active, setActive] = useState<{ kind: Kind; side: Side }>({ kind: 'padding', side: 'top' })
  const prop = property(active.kind, active.side), value = selection.values[prop] ?? ''
  const [draft, setDraft] = useState(value), focused = useRef(false)
  useEffect(() => { if (!focused.current) setDraft(value) }, [value, prop])
  function ring(kind: Kind, child: React.ReactNode) {
    return <div className={'box-ring ' + kind}>
      <span className="box-name">{kind}</span>
      {sides.map(side => <button key={side} title={property(kind, side)} aria-label={'Select ' + property(kind, side)}
        className={'box-edge ' + side + (active.kind === kind && active.side === side ? ' active' : '')}
        onClick={() => setActive({ kind, side })}>{selection.values[property(kind, side)]?.replace(/px$/, '') || '—'}</button>)}
      <div className="box-inner">{child}</div>
    </div>
  }
  return <div className="box-model">
    {ring('margin', ring('border', ring('padding', <div className="box-content">Content</div>)))}
    <div className="box-control"><label>{prop}
      <input aria-label={prop} value={draft} onFocus={() => { focused.current = true }} onBlur={() => { focused.current = false; setDraft(value) }}
        onChange={e => { setDraft(e.target.value); if (CSS.supports(prop, e.target.value)) change(prop, e.target.value, linked) }}/>
    </label><label className="link-sides"><input type="checkbox" checked={linked} onChange={e => setLinked(e.target.checked)}/> Link sides</label></div>
  </div>
}
