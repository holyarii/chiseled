import { htmlNodes } from './editing.ts'
import { Project } from './project.ts'

type Run = { start: number; end: number; value: string; breaks: string[] }
export const TEXT_LIMIT = 100000

export function textRuns(source: string, id: string): Run[] {
  const parent = htmlNodes(source).find(n => n.id === id)?.node
  if (!parent || parent.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
    ['script','style','textarea','select','option','title','head','input'].includes(parent.tagName)) return []
  const runs: Run[] = []
  const tag = parent.sourceCodeLocation?.startTag
  if (!tag) return []
  let current: Run = { start: tag.endOffset, end: tag.endOffset, value: '', breaks: [] }
  for (const child of parent.childNodes) {
    const loc = child.sourceCodeLocation
    const text = child.nodeName === '#text' && 'value' in child ? child.value : undefined
    const br = 'tagName' in child && child.tagName === 'br' && !child.attrs.length
    if (!loc) return []
    if (text === undefined && !br) {
      runs.push(current)
      current = { start: loc.endOffset, end: loc.endOffset, value: '', breaks: [] }
      continue
    }
    current.end = loc.endOffset
    current.value += br ? '\n' : text
    if (br) current.breaks.push(source.slice(loc.startOffset, loc.endOffset))
    else current.breaks.push(...Array((text ?? '').split('\n').length - 1).fill('\n'))
  }
  runs.push(current)
  return runs
}

export function editText(project: Project, entry: string, id: string, index: number, before: string, after: string) {
  if (!Number.isInteger(index) || index < 0 || before.length > TEXT_LIMIT || after.length > TEXT_LIMIT ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(after)) throw new Error('Invalid text edit.')
  const source = project.source(entry)
  const run = textRuns(source, id)[index]
  if (!run || run.value !== before) throw new Error('Text source changed or cannot be mapped safely.')
  if (before === after) return
  const original = project.text(entry, true)!
  const initial = textRuns(original, id)[index]
  const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const replacement = initial?.value === after ? original.slice(initial.start, initial.end) :
    after.split('\n').map((part, i) => (i ? run.breaks[i - 1] ?? '<br>' : '') + escape(part)).join('')
  project.update(entry, new TextEncoder().encode(source.slice(0, run.start) + replacement + source.slice(run.end)))
}
