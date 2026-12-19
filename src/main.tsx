import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Monitor, Tablet, Smartphone, FolderOpen, MousePointer2, Type, Undo2, Redo2, Download, Files, Network, Layers, PanelLeftClose, PanelRightClose, Sun, Moon, FileCode2, Maximize2, Minimize2 } from 'lucide-react'
import { importZip, Project } from './project'
import { renderPreview } from './preview'
import { sourceRules, propertyNames, suggestedTarget, declaration, type Target } from './editing'
import { stylePatch } from './stylePatch'
import { exportProject } from './exportProject'
import { EditHistory } from './history'
import { type Selection, type TreeItem } from './bridge'
import { readMessage } from './bridgeMessages'
import { Inspector } from './Inspector'
import { Hierarchy } from './Hierarchy'
import './style.css'

type Tab = 'Files' | 'Elements' | 'Styles'
type View = 'desktop' | 'tablet' | 'mobile'
const widths: Record<View, number | undefined> = { desktop: undefined, tablet: 768, mobile: 390 }

function App() {
  const [project, setProject] = useState<Project>()
  const [name, setName] = useState('')
  const [entry, setEntry] = useState('')
  const [error, setError] = useState('')
  const [tab, setTab] = useState<Tab>('Files')
  const [view, setView] = useState<View>('desktop')
  const [theme, setTheme] = useState<'dark' | 'light'>('dark')
  const [left, setLeft] = useState(() => window.innerWidth > 600)
  const [right, setRight] = useState(() => window.innerWidth > 900)
  const [full, setFull] = useState(false)
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 })
  const [history, setHistory] = useState<EditHistory | null>(null)
  const [revision, setRevision] = useState(0)
  const [documentVersion, setDocumentVersion] = useState(0)
  const [selectMode, setSelectMode] = useState(true)
  const [textMode, setTextMode] = useState(false)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [tree, setTree] = useState<TreeItem[]>([])
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const selectedId = useRef<string | null>(null)
  const scroll = useRef<[number, number]>([0, 0])
  const nodes = useRef(new Set<string>())
  const treeRef = useRef<TreeItem[]>([])
  const [leftWidth, setLeftWidth] = useState(240)
  const [rightWidth, setRightWidth] = useState(260)
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 600px)')
    const compact = window.matchMedia('(max-width: 900px)')
    const syncLeft = () => setLeft(!narrow.matches)
    const syncRight = () => setRight(!compact.matches)
    narrow.addEventListener('change', syncLeft)
    compact.addEventListener('change', syncRight)
    return () => {
      narrow.removeEventListener('change', syncLeft)
      compact.removeEventListener('change', syncRight)
    }
  }, [])
  const file = useRef<HTMLInputElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const rules = useMemo(() => { void revision; return project && entry ? sourceRules(project, entry) : [] }, [project, entry, revision])
  const preview = useMemo(() => {
    void documentVersion
    if (!project || !entry) return { html: '', error: '', token: '' }
    const token = crypto.randomUUID()
    try { return { html: renderPreview(project, entry, false, { token, attribute: 'data-cz-' + token }), error: '', token } }
    catch (e) { return { html: '', error: e instanceof Error ? e.message : 'Preview failed.', token } }
  }, [project, entry, documentVersion])
  const patch = useMemo(() => {
    if (!project || !entry || !preview.token || !revision) return null
    try {
      const attribute = 'data-cz-' + preview.token
      return stylePatch(renderPreview(project, entry, false, { token: preview.token, attribute }), attribute)
    } catch { return null }
  }, [project, entry, revision, preview.token])
  const failedPatch = useRef(-1)
  useEffect(() => {
    if (project && revision && !patch && failedPatch.current !== revision) {
      failedPatch.current = revision
      setDocumentVersion(v => v + 1)
    }
  }, [project, revision, patch])
  const live = useRef({ token: '', rules, selectMode, textMode, history, patch })
  live.current = { token: preview.token, rules, selectMode, textMode, history, patch }
  const actions = useRef<{ text: (node: string, run: number, before: string, after: string) => void;
    manipulate: (node: string, values: Record<string, string>) => void }>({ text: () => {}, manipulate: () => {} })
  function send(message: object) {
    frame.current?.contentWindow?.postMessage({ ...message, token: live.current.token }, '*')
  }
  function refresh() { setRevision(r => r + 1) }
  const undoRef = useRef<(redo?: boolean) => void>(() => {})
  function undo(redo = false) {
    const h = live.current.history
    if (!h || !(redo ? h.canRedo : h.canUndo)) return
    if (redo) h.redo(); else h.undo()
    setDocumentVersion(v => v + 1); refresh()
  }
  undoRef.current = undo
  function reveal(id: string) {
    const parents = new Map(treeRef.current.map(n => [n.id, n.parent]))
    setExpanded(old => {
      const next = new Set(old)
      let parent = parents.get(id)
      while (parent) { next.add(parent); parent = parents.get(parent) }
      return next
    })
  }
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== 'null') return
      const state = live.current
      const message = readMessage(event.data, state.token, new Set(state.rules.map(r => r.id)), nodes.current)
      if (!message) return
      if (message.type === 'ready') {
        send({ type: 'init', rules: state.rules.map(({ id, selectors, conditions }) => ({ id, selectors, conditions })),
          props: propertyNames, selected: selectedId.current, scroll: scroll.current, enabled: state.selectMode, textMode: state.textMode })
        if (state.patch) send({ type: 'styles', ...state.patch, rules: state.rules.map(({ id, selectors, conditions }) => ({ id, selectors, conditions })) })
      } else if (message.type === 'tree') {
        treeRef.current = message.tree; nodes.current = new Set(message.tree.map(n => n.id)); setTree(message.tree)
      } else if (message.type === 'selection') {
        const id = message.selection?.id ?? null
        if (id && id !== selectedId.current) { reveal(id); setTab('Elements'); setRight(true) }
        selectedId.current = id; setSelection(message.selection)
      } else if (message.type === 'scroll') scroll.current = [...message.scroll]
      else if (message.type === 'textCommit') actions.current.text(message.node, message.run, message.before, message.after)
      else if (message.type === 'manipCommit') actions.current.manipulate(message.node, message.values)
      else if (message.type === 'patchFailed') { setDocumentVersion(v => v + 1) }
      else if (message.type === 'undo' || message.type === 'redo') undoRef.current(message.type === 'redo')
    }
    const keyboard = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && ['z','y'].includes(e.key.toLowerCase())) {
        if (e.target instanceof HTMLInputElement) e.target.blur()
        e.preventDefault(); undoRef.current(e.shiftKey || e.key.toLowerCase() === 'y')
      }
    }
    window.addEventListener('message', receive); window.addEventListener('keydown', keyboard)
    return () => { window.removeEventListener('message', receive); window.removeEventListener('keydown', keyboard) }
  }, [])
  useEffect(() => { send({ type: 'mode', enabled: selectMode, textMode }) }, [selectMode, textMode])
  useEffect(() => {
    if (patch) send({ type: 'styles', ...patch, rules: rules.map(({ id, selectors, conditions }) => ({ id, selectors, conditions })) })
  }, [patch, rules])
  function clearSelection() {
    selectedId.current = null; scroll.current = [0, 0]; nodes.current.clear(); treeRef.current = []
    setSelection(null); setTree([]); setExpanded(new Set())
  }
  function switchEntry(path: string) { clearSelection(); setEntry(path) }
  function perform(action: () => void) {
    try { action(); refresh() } catch (e) { setError(e instanceof Error ? e.message : 'Edit failed.') }
  }
  function change(target: Target, prop: string, value: string, priority?: boolean) {
    if (history && selection) perform(() => history.change(entry, selection.id, target, prop, value, priority))
  }
  actions.current = {
    text: (node, run, before, after) => {
      if (!history || node !== selectedId.current) return
      perform(() => { history.text(entry, node, run, before, after); setDocumentVersion(v => v + 1) })
    },
    manipulate: (node, values) => {
      if (!history || !selection || node !== selection.id || !selection.complete) return
      perform(() => history.batch(entry, node, 'manipulate:' + node, Object.entries(values).map(([prop, value]) => {
        const { target, important } = suggestedTarget(project!, entry, node, rules, selection.matches, prop, selection.complete)
        return { target, prop, value, important }
      })))
    },
  }
  useEffect(() => {
    if (!selection || !project) { send({ type: 'hints', node: null, values: {} }); return }
    const values: Record<string, string> = {}
    if (selection.complete) for (const prop of ['width','height','left','top']) {
      const { target } = suggestedTarget(project, entry, selection.id, rules, selection.matches, prop, true)
      const value = declaration(project, entry, target, prop)?.value
      if (value && /^-?\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw)$/.test(value) && Math.abs(parseFloat(value)) <= 100000) values[prop] = value
    }
    send({ type: 'hints', node: selection.id, values })
  }, [selection, project, entry, rules])
  function download(original = false) {
    if (!project) return
    try {
      const bytes = exportProject(project, original)
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/zip' }))
      const link = document.createElement('a'); link.href = url; link.download = (name || 'chiseled') + (original ? '-original' : '') + '.zip'
      link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch { setError('Export failed.') }
  }
  useEffect(() => {
    const iframe = frame.current
    if (!iframe) return
    const observer = new ResizeObserver(([item]) => {
      setDimensions({ width: Math.round(item.contentRect.width), height: Math.round(item.contentRect.height) })
    })
    observer.observe(iframe)
    return () => observer.disconnect()
  }, [preview.html])

  async function loadProject(selected?: File) {
    if (!selected) return
    try {
      if (selected.size > 64 * 1024 * 1024) throw new Error('ZIP exceeds the 64 MB limit.')
      const next = importZip(new Uint8Array(await selected.arrayBuffer()))
      const entries = next.entries()
      clearSelection(); setHistory(new EditHistory(next)); setRevision(0); setProject(next); setName(selected.name.replace(/\.zip$/i, ''))
      setEntry(entries.find(p => /(^|\/)index\.html?$/i.test(p)) ?? entries[0])
      setError('')
    } catch (e) { setError(e instanceof Error ? e.message : 'Import failed.') }
    if (file.current) file.current.value = ''
  }
  function resize(side: 'left' | 'right', event: React.PointerEvent<HTMLDivElement>) {
    const start = event.clientX, width = side === 'left' ? leftWidth : rightWidth
    event.currentTarget.setPointerCapture(event.pointerId)
    const target = event.currentTarget
    const move = (e: PointerEvent) => {
      const next = Math.max(160, Math.min(420, width + (e.clientX - start) * (side === 'left' ? 1 : -1)))
      if (side === 'left') setLeftWidth(next); else setRightWidth(next)
    }
    const end = () => { target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', end); target.removeEventListener('pointercancel', end) }
    target.addEventListener('pointermove', move); target.addEventListener('pointerup', end); target.addEventListener('pointercancel', end)
  }
  return <div className={'app ' + theme}>
    <header className="toolbar">
      <strong className="wordmark">Chiseled</strong><span className="divider" />
      <button onClick={() => file.current?.click()}><FolderOpen size={16}/> Import</button>
      <input ref={file} type="file" accept=".zip,application/zip" hidden onChange={e => void loadProject(e.target.files?.[0])}/>
      <span className="project-name">{name || 'Untitled project'}</span><span className="divider" />
      <div className="group"><button title="Selection tool" aria-label="Selection tool" aria-pressed={selectMode && !textMode} className={selectMode && !textMode ? 'active' : ''} onClick={() => { setSelectMode(true); setTextMode(false) }}><MousePointer2 size={16}/></button><button title="Text tool · double-click text to edit" aria-label="Text tool" aria-pressed={textMode} className={textMode ? 'active' : ''} onClick={() => { setSelectMode(true); setTextMode(!textMode) }}><Type size={16}/></button></div>
      <div className="group"><button disabled={!history?.canUndo} aria-label="Undo" onClick={() => undo()}><Undo2 size={16}/></button><button disabled={!history?.canRedo} aria-label="Redo" onClick={() => undo(true)}><Redo2 size={16}/></button></div>
      <div className="group views">{([['desktop', Monitor], ['tablet', Tablet], ['mobile', Smartphone]] as const).map(([v, Icon]) =>
        <button key={v} title={v} aria-label={v + ' viewport'} aria-pressed={view === v} className={view === v ? 'active' : ''} onClick={() => setView(v)}><Icon size={16}/></button>)}</div>
      <div className="spacer"/>
      <button disabled={!project} onClick={() => download()}><Download size={16}/> Export</button>
      <button disabled={!project} title="Download the original ZIP contents" onClick={() => download(true)}>Original ZIP</button>
      <button aria-label="Toggle theme" title="Toggle theme" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={16}/> : <Moon size={16}/>}</button>
    </header>
    {error && <div className="error" role="alert">{error} <button onClick={() => setError('')}>Dismiss</button></div>}
    <main className="workspace">
      {!full && left && <aside className="sidebar left" style={{ width: leftWidth }}>
        <nav className="tabs">{([['Files', Files], ['Elements', Network], ['Styles', Layers]] as const).map(([t, Icon]) =>
          <button key={t} className={tab === t ? 'selected' : ''} onClick={() => setTab(t)}><Icon size={15}/>{t}</button>)}</nav>
        <div className="panel-content">
          {tab === 'Files' ? <><div className="section-title">Project files</div>
            {project ? project.paths().map(path => <div className="file-row" key={path}><FileCode2 size={14}/><span>{path}{project.modified().includes(path) && <b title="Modified"> •</b>}</span></div>) : <p>No project imported.</p>}</> :
            <><div className="section-title">{tab === 'Elements' ? 'HTML hierarchy' : 'Stylesheets'}</div>
              {tab === 'Elements' ? <Hierarchy tree={tree} selected={selection?.id ?? null} expanded={expanded} toggle={id => setExpanded(old => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next })} select={id => send({ type: 'select', id, scroll: true })}/> : tab === 'Styles' && project ? project.paths().filter(p => /\.css$/i.test(p)).map(p => <div className="file-row" key={p}>{p}</div>) : <p>Import a project to view stylesheets.</p>}</>}
        </div>
      </aside>}
      {!full && left && <div className="resize" onPointerDown={e => resize('left', e)}/>}
      <section className="canvas">
        <div className="canvas-bar">{!full && <button title="Toggle project panel" aria-label="Toggle project panel" onClick={() => setLeft(!left)}><PanelLeftClose size={16}/></button>}
          <span>{entry || 'Canvas'}</span><div className="spacer"/>
          {preview.html && <span className="viewport-size" title="Preview viewport in CSS pixels">{dimensions.width} × {dimensions.height}</span>}
          {project && <select aria-label="HTML entry point" value={entry} onChange={e => switchEntry(e.target.value)}>{project.entries().map(p => <option key={p}>{p}</option>)}</select>}
          {!full && <button title="Toggle inspector" aria-label="Toggle inspector" onClick={() => setRight(!right)}><PanelRightClose size={16}/></button>}
          <button title="Full canvas" aria-label="Full canvas" aria-pressed={full} onClick={() => setFull(!full)}>{full ? <Minimize2 size={16}/> : <Maximize2 size={16}/>}</button>
        </div>
        <div className={'canvas-body' + (full ? ' full-canvas' : '')}>
          {preview.error ? <p role="alert">{preview.error}</p> : preview.html ?
            <div className={'frame-wrap' + (view !== 'desktop' ? ' preset' : '')} style={{ width: widths[view] ?? '100%' }}><iframe ref={frame} title="Website preview" sandbox="allow-scripts" srcDoc={preview.html}/></div> :
            <div className="empty"><FolderOpen size={32} strokeWidth={1.3}/><h1>Import a website</h1><p>Open a ZIP archive to preview your static site.</p><button className="primary" onClick={() => file.current?.click()}>Import project</button><small>Files stay on this device.</small></div>}
        </div>
      </section>
      {!full && right && <div className="resize" onPointerDown={e => resize('right', e)}/>}
      {!full && right && <aside className="sidebar right" style={{ width: rightWidth }}>
        {project && entry ? <Inspector key={entry + ':' + (selection?.id ?? '')} project={project} entry={entry} selection={selection} rules={rules} history={history}
          change={change} batch={changes => history && selection && perform(() => history.batch(entry, selection.id, 'box:' + changes.map(c => c.prop).join(','), changes))}
          reset={(target, prop) => history && perform(() => history.reset(entry, target, prop))}
          resetNode={() => history && selection && perform(() => history.resetNode(entry, selection.id))}/> :
          <><div className="inspector-head">Inspector</div><p className="panel-note">Import a project to inspect elements.</p></>}
        {selection && <button className="panel-note" onClick={() => send({ type: 'select', id: null })}>Deselect</button>}
      </aside>}
    </main>
    <footer><span>Local workspace</span><span>{project ? project.paths().length + ' files' : 'No project'}</span></footer>
  </div>
}
createRoot(document.getElementById('root')!).render(<App/>)
