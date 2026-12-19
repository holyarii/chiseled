import type { SourceRule } from './editing'

export type BridgeConfig = { token: string; attribute: string }
export type BridgeRule = Pick<SourceRule, 'id' | 'selectors' | 'conditions'>
export type TreeItem = { id: string; parent: string | null; tag: string; name: string; classes: string }
export type Selection = { id: string; tag: string; name: string; classes: string; complete: boolean; values: Record<string, string>; matches: { id: string; depth: number; selectorIndex: number }[] }

// This function is serialized into the isolated preview. Keep all runtime dependencies inside it.
export function previewBridge(config: BridgeConfig) {
  const { token, attribute } = config
  let selected: Element | null = null, hovered: Element | null = null
  let rules: BridgeRule[] = [], props: string[] = [], enabled = true, textMode = false
  const send = (type: string, data: object = {}) => parent.postMessage({ token, type, ...data }, '*')
  let editing: { wrapper: HTMLElement; originals: Node[]; id: string; run: number; before: string; multiline: boolean } | null = null
  const finishText = (commit: boolean) => {
    if (!editing) return
    const { wrapper, originals, id: node, run, before } = editing
    editing = null
    const read = (el: Node): string => {
      if (el.nodeType === Node.TEXT_NODE) return el.textContent ?? ''
      if (el instanceof Element && el.tagName === 'BR') return '\n'
      let value = ''
      for (const child of el.childNodes) {
        if (child instanceof Element && ['DIV','P'].includes(child.tagName) && value && !value.endsWith('\n')) value += '\n'
        value += read(child)
      }
      return value
    }
    let after = read(wrapper)
    if (!before.includes('\u00a0')) after = after.replace(/\u00a0/g, ' ')
    if (after === '\n' && wrapper.childNodes.length === 1 && wrapper.firstChild instanceof HTMLBRElement) after = ''
    wrapper.replaceWith(...originals)
    if (commit && after !== before && after.length <= 100000) send('textCommit', { node, run, before, after })
  }
  const startText = (event: MouseEvent) => {
    if (!enabled || editing) return
    const range = document.caretRangeFromPoint?.(event.clientX, event.clientY)
    const text = range?.startContainer ?? window.getSelection()?.anchorNode
    if (!text || text.nodeType !== Node.TEXT_NODE || !text.textContent?.trim()) return
    const el = text.parentElement, node = id(el)
    if (!el || !node || el.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
      ['SCRIPT','STYLE','TEXTAREA','SELECT','OPTION','TITLE','INPUT','HEAD'].includes(el.tagName)) return
    const groups: Node[][] = [[]]
    for (const child of el.childNodes) {
      if (child.nodeType === Node.TEXT_NODE || child instanceof HTMLBRElement && !child.attributes.length) groups.at(-1)!.push(child)
      else groups.push([])
    }
    const run = groups.findIndex(g => g.includes(text))
    if (run < 0) return
    const group = groups[run], before = group.map(n => n instanceof HTMLBRElement ? '\n' : n.textContent ?? '').join('')
    if (before.length > 100000) return
    event.preventDefault(); event.stopImmediatePropagation()
    select(el)
    const wrapper = document.createElement('span')
    wrapper.contentEditable = 'plaintext-only'
    wrapper.spellcheck = false
    wrapper.style.cssText = 'all:unset!important;display:inline!important;white-space:inherit!important;cursor:text!important;'
    const originals = group.map(n => n.cloneNode(true))
    el.insertBefore(wrapper, group[0])
    wrapper.append(...group)
    editing = { wrapper, originals, id: node, run, before,
      multiline: /^(P|LI|DIV|SECTION|ARTICLE|BLOCKQUOTE|PRE|TD|TH)$/.test(el.tagName) || before.includes('\n') }
    wrapper.addEventListener('blur', () => finishText(true), { once: true })
    wrapper.addEventListener('paste', e => {
      e.preventDefault()
      const value = e.clipboardData?.getData('text/plain') ?? ''
      if ((wrapper.textContent?.length ?? 0) + value.length <= 100000) document.execCommand('insertText', false, value)
    })
    wrapper.addEventListener('drop', e => e.preventDefault())
    wrapper.addEventListener('beforeinput', e => {
      if ((wrapper.textContent?.length ?? 0) > 100000 && !(e as InputEvent).inputType.startsWith('delete')) e.preventDefault()
    })
    wrapper.focus()
    const caret = document.createRange()
    caret.setStart(text, Math.min(range?.startOffset ?? 0, text.textContent?.length ?? 0)); caret.collapse(true)
    const selection = window.getSelection(); selection?.removeAllRanges(); selection?.addRange(caret)
  }
  const host = document.createElement('div')
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;'
  const shadow = host.attachShadow({ mode: 'closed' })
  const box = (color: string) => {
    const el = document.createElement('div')
    el.style.cssText = 'position:fixed;pointer-events:none;display:none;box-sizing:border-box;border:2px solid ' + color + ';'
    shadow.append(el)
    return el
  }
  const hoverBox = box('#ef9d42'), selectBox = box('#648aff')
  let resizeHints: Record<string, string> = {}
  let dragging = false
  let suppressClick = false
  const handles = [['width'], ['height'], ['width','height'], ['left','top']].map((axes, index) => {
    const handle = document.createElement('button')
    handle.type = 'button'; handle.tabIndex = -1
    handle.style.cssText = 'all:initial!important;position:fixed!important;display:none!important;pointer-events:auto!important;width:10px!important;height:10px!important;background:#fff!important;border:2px solid #648aff!important;box-sizing:border-box!important;'
    handle.style.setProperty('cursor', ['ew-resize','ns-resize','nwse-resize','move'][index], 'important')
    shadow.append(handle)
    handle.addEventListener('pointerdown', e => {
      if (!selected || !axes.every(p => resizeHints[p]) || dragging) return
      e.preventDefault(); e.stopPropagation()
      const el = selected as HTMLElement, original = el.getAttribute('style'), x = e.clientX, y = e.clientY
      const values: Record<string, string> = {}, computed = getComputedStyle(el)
      const sizes = axes.map(p => {
        const match = resizeHints[p].match(/^(-?[\d.]+)(px|rem|em|%|vh|vw)$/)!
        const number = Number(match[1]), unit = match[2], pixels = parseFloat(computed.getPropertyValue(p))
        const fallback = unit === 'px' ? 1 : unit === 'rem' ? parseFloat(getComputedStyle(document.documentElement).fontSize) :
          unit === 'em' ? parseFloat(computed.fontSize) : unit === 'vw' ? innerWidth / 100 : unit === 'vh' ? innerHeight / 100 :
          (p === 'width' || p === 'left' ? el.parentElement?.clientWidth : el.parentElement?.clientHeight) || 0
        return { p, number, unit, factor: number && Number.isFinite(pixels) ? pixels / number : unit === '%' ? fallback / 100 : fallback }
      })
      if (sizes.some(s => !Number.isFinite(s.factor) || s.factor <= 0)) return
      dragging = true; handle.setPointerCapture(e.pointerId)
      const move = (event: PointerEvent) => {
        for (const { p, number, unit, factor } of sizes) {
          const value = Math.max(p === 'width' || p === 'height' ? 0 : -100000, Math.min(100000, Math.round((number +
            (p === 'width' || p === 'left' ? event.clientX - x : event.clientY - y) / factor) * 100) / 100))
          values[p] = value + unit; el.style.setProperty(p, values[p], 'important')
        }
        redraw()
      }
      const end = (event: PointerEvent) => {
        handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', end); handle.removeEventListener('pointercancel', end)
        if (original === null) el.removeAttribute('style'); else el.setAttribute('style', original)
        dragging = false; redraw()
        if (event.type === 'pointerup') {
          suppressClick = true; setTimeout(() => { suppressClick = false }, 0)
          if (Object.keys(values).length) send('manipCommit', { node: id(el), values })
        }
      }
      handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', end); handle.addEventListener('pointercancel', end)
    })
    return handle
  })
  document.documentElement.append(host)
  const id = (el: Element | null) => el?.getAttribute(attribute) ?? null
  const find = (el: Element | null): Element | null => {
    while (el && el !== document.documentElement) {
      if (id(el) !== null && document.body.contains(el) && !['SCRIPT','STYLE','LINK'].includes(el.tagName.toUpperCase())) return el
      el = el.parentElement
    }
    return null
  }
  const byId = (value: string) => /^\d+$/.test(value) ? document.querySelector('[' + attribute + '="' + value + '"]') : null
  const draw = (el: Element | null, overlay: HTMLElement) => {
    if (!el?.isConnected) { overlay.style.display = 'none'; return }
    const rect = el.getBoundingClientRect()
    Object.assign(overlay.style, { display: rect.width && rect.height ? 'block' : 'none', left: rect.left + 'px',
      top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px' })
  }
  const redraw = () => {
    draw(selected, selectBox); draw(hovered === selected ? null : hovered, hoverBox)
    const rect = selected?.getBoundingClientRect()
    const can = !!selected && !!rect?.width && !!rect.height && getComputedStyle(selected).display !== 'inline' &&
      getComputedStyle(selected).transform === 'none' && enabled
    handles.forEach((handle, i) => {
      const supported = i === 0 ? resizeHints.width : i === 1 ? resizeHints.height : i === 2 ?
        resizeHints.width && resizeHints.height : resizeHints.left && resizeHints.top && selected && getComputedStyle(selected).position !== 'static'
      handle.style.setProperty('display', can && supported && !editing ? 'block' : 'none', 'important')
      if (rect) {
        handle.style.setProperty('left', (i === 3 ? rect.left : i === 1 ? rect.left + rect.width / 2 : rect.right) - 5 + 'px', 'important')
        handle.style.setProperty('top', (i === 3 ? rect.top : i === 0 ? rect.top + rect.height / 2 : rect.bottom) - 5 + 'px', 'important')
      }
    })
  }
  const report = () => {
    if (!selected?.isConnected) { selected = null; send('selection', { selection: null }); redraw(); return }
    const computed = getComputedStyle(selected), values: Record<string, string> = {}
    for (const prop of props) values[prop] = computed.getPropertyValue(prop)
    const matches: Selection['matches'] = []
    let ancestor: Element | null = selected, depth = 0, complete = true
    const deadline = performance.now() + 150
    scan:
    while (ancestor && depth < 64) {
      for (const rule of rules) {
        if (performance.now() > deadline || matches.length >= 20000) { complete = false; break scan }
        try {
          if (!rule.conditions.every(c => c.kind === 'media' ? matchMedia(c.value).matches :
            c.kind === 'supports' ? CSS.supports(c.value) : true)) continue
          const selectorIndex = rule.selectors.findIndex(selector => ancestor!.matches(selector))
          if (selectorIndex >= 0) matches.push({ id: rule.id, depth, selectorIndex })
        } catch { /* Unsupported selectors cannot be mapped safely. */ }
      }
      ancestor = ancestor.parentElement; depth++
    }
    if (ancestor) complete = false
    send('selection', { selection: { id: id(selected), tag: selected.tagName.toLowerCase(), name: selected.id.slice(0, 200), classes: (selected.getAttribute('class') ?? '').slice(0, 300), complete, values, matches } })
    redraw()
  }
  const select = (el: Element | null, scroll = false) => {
    if (selected !== el) resizeHints = {}
    selected = el; hovered = null
    if (scroll) el?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    report()
  }
  document.addEventListener('pointermove', e => { hovered = enabled && !editing ? find(e.target as Element) : null; redraw() }, true)
  document.addEventListener('pointerleave', () => { hovered = null; redraw() }, true)
  document.addEventListener('click', e => {
    if (suppressClick) { e.preventDefault(); e.stopImmediatePropagation(); suppressClick = false; return }
    if (editing?.wrapper.contains(e.target as Node)) { if ((e.target as Element).closest('a')) e.preventDefault(); return }
    if (textMode) startText(e)
    if (editing) return
    e.preventDefault(); e.stopImmediatePropagation()
    if (enabled) select(find(e.target as Element))
  }, true)
  document.addEventListener('dblclick', startText, true)
  document.addEventListener('submit', e => e.preventDefault(), true)
  document.addEventListener('keydown', e => {
    if (editing) {
      if (e.key === 'Escape') { e.preventDefault(); finishText(false); return }
      if (e.key === 'Enter') {
        e.preventDefault()
        if (e.shiftKey || editing.multiline) document.execCommand('insertLineBreak')
        else finishText(true)
        return
      }
      return
    }
    if (e.key === 'Escape') { e.preventDefault(); select(null) }
    if ((e.ctrlKey || e.metaKey) && ['z','y'].includes(e.key.toLowerCase())) {
      e.preventDefault(); send(e.shiftKey || e.key.toLowerCase() === 'y' ? 'redo' : 'undo')
    }
  }, true)
  addEventListener('scroll', () => { redraw(); send('scroll', { x: scrollX, y: scrollY }) }, true)
  addEventListener('resize', () => { redraw(); if (selected) report() })
  addEventListener('message', e => {
    const m = e.data
    if (e.source !== parent || !m || m.token !== token || typeof m.type !== 'string') return
    if (m.type === 'init' && Array.isArray(m.rules) && Array.isArray(m.props)) {
      rules = m.rules.slice(0, 10000); props = m.props.slice(0, 100)
      enabled = m.enabled !== false
      textMode = m.textMode === true
      const tree: TreeItem[] = []
      for (const el of [document.body, ...document.body.querySelectorAll('[' + attribute + ']')]) {
        if (id(el) === null || ['SCRIPT','STYLE','LINK'].includes(el.tagName.toUpperCase())) continue
        tree.push({ id: id(el)!, parent: id(find(el.parentElement)), tag: el.tagName.toLowerCase(),
          name: el.id.slice(0, 200), classes: (el.getAttribute('class') ?? '').slice(0, 300) })
        if (tree.length >= 5000) break
      }
      send('tree', { tree })
      if (Array.isArray(m.scroll) && m.scroll.every((n: unknown) => typeof n === 'number' && Number.isFinite(n))) scrollTo(m.scroll[0], m.scroll[1])
      select(typeof m.selected === 'string' ? byId(m.selected) : null)
    } else if (m.type === 'hints') {
      resizeHints = m.node === id(selected) && m.values && typeof m.values === 'object' ? m.values : {}
      redraw()
    } else if (m.type === 'select') { resizeHints = {}; select(typeof m.id === 'string' ? byId(m.id) : null, !!m.scroll) }
    else if (m.type === 'styles' && Array.isArray(m.styles) && Array.isArray(m.inline) && Array.isArray(m.rules)) {
      const styles = [...document.querySelectorAll('style')]
      if (styles.length !== m.styles.length || m.inline.length > 20000 ||
        !m.styles.every((s: unknown) => typeof s === 'string' && s.length <= 33554432)) { send('patchFailed'); return }
      styles.forEach((el, i) => { if (el.textContent !== m.styles[i]) el.textContent = m.styles[i] })
      const inline = new Map<string, string>(m.inline.filter((x: { id?: unknown; style?: unknown }) =>
        x && typeof x.id === 'string' && /^\d+$/.test(x.id) && typeof x.style === 'string').map((x: { id: string; style: string }) => [x.id, x.style]))
      for (const el of document.querySelectorAll('[' + attribute + ']')) {
        const style = inline.get(id(el)!)
        if (style === undefined) { if (el.hasAttribute('style')) el.removeAttribute('style') }
        else if (el.getAttribute('style') !== style) el.setAttribute('style', style)
      }
      rules = m.rules.slice(0, 10000)
      if (selected) report()
    }
    else if (m.type === 'mode') { enabled = m.enabled !== false; textMode = m.textMode === true; hovered = null; redraw() }
  })
  send('ready')
}
