import { Project } from './project.ts'
import { declaration, editDeclaration, type Target } from './editing.ts'
import { editText, textRuns } from './textEditing.ts'

type Edit = { node: string; entry: string; target: Target; prop: string }
type TextEdit = { entry: string; node: string; run: number; original: string }
type Snapshot = { files: Map<string, string>; edits: Map<string, Edit>; texts: Map<string, TextEdit> }
type Step = { before: Snapshot; after: Snapshot; key: string; time: number }

export class EditHistory {
  private past: Step[] = []
  private future: Step[] = []
  private edits = new Map<string, Edit>()
  private texts = new Map<string, TextEdit>()
  private project: Project
  constructor(project: Project) { this.project = project }
  private snapshot(): Snapshot {
    return { files: new Map(this.project.modified().map(path => [path, this.project.text(path)!])), edits: new Map(this.edits), texts: new Map(this.texts) }
  }
  private restore(snapshot: Snapshot) {
    for (const path of new Set([...this.project.modified(), ...snapshot.files.keys()])) {
      const value = snapshot.files.get(path)
      this.project.update(path, value === undefined ? this.project.read(path, true)! : new TextEncoder().encode(value))
    }
    this.edits = new Map(snapshot.edits); this.texts = new Map(snapshot.texts)
  }
  private transaction(key: string, run: () => void) {
    const before = this.snapshot()
    try { run() } catch (error) { this.restore(before); throw error }
    const after = this.snapshot()
    if (JSON.stringify([...before.files]) === JSON.stringify([...after.files])) return
    const time = Date.now(), last = this.past.at(-1)
    if (last && last.key === key && time - last.time < 900) { last.after = after; last.time = time }
    else this.past.push({ before, after, key, time })
    const size = () => this.past.reduce((sum, step) => sum + [...step.before.files.values(), ...step.after.files.values()]
      .reduce((n, text) => n + text.length * 2, 0), 0)
    while (this.past.length > 1 && (this.past.length > 60 || size() > 32 * 1024 * 1024)) this.past.shift()
    this.future = []
  }
  change(entry: string, node: string, target: Target, prop: string, value: string, priority?: boolean) {
    const key = JSON.stringify(['inline' in target ? entry : '', target, prop])
    this.transaction(key, () => this.apply(entry, node, target, prop, value, priority))
  }
  private apply(entry: string, node: string, target: Target, prop: string, value: string, priority?: boolean) {
    const key = JSON.stringify(['inline' in target ? entry : '', target, prop])
    const current = declaration(this.project, entry, target, prop)
    editDeclaration(this.project, entry, target, prop, value, priority ?? current?.important)
    if (!this.edits.has(key)) this.edits.set(key, { node, entry, target, prop })
  }
  batch(entry: string, node: string, key: string, changes: { target: Target; prop: string; value: string; important?: boolean }[]) {
    this.transaction(key, () => {
      for (const c of changes) this.apply(entry, node, c.target, c.prop, c.value, c.important)
    })
  }
  text(entry: string, node: string, run: number, before: string, after: string) {
    const key = JSON.stringify([entry, node, run])
    this.transaction('text:' + key, () => {
      const original = textRuns(this.project.text(entry, true) ?? '', node)[run]?.value
      if (original === undefined) throw new Error('Text source is unavailable.')
      editText(this.project, entry, node, run, before, after)
      if (after === original) this.texts.delete(key)
      else this.texts.set(key, { entry, node, run, original })
    })
  }
  reset(entry: string, target: Target, prop: string) {
    const key = JSON.stringify(['inline' in target ? entry : '', target, prop])
    this.transaction('reset:' + key, () => this.resetOne(key, entry, target, prop))
  }
  private resetOne(key: string, entry: string, target: Target, prop: string) {
    const original = declaration(this.project, entry, target, prop, true)
    editDeclaration(this.project, entry, target, prop, original?.value, original?.important, true)
    this.edits.delete(key)
  }
  resetNode(entry: string, node: string) {
    this.transaction('reset-node:' + node, () => {
      for (const [key, edit] of this.edits) if (edit.node === node && edit.entry === entry) this.resetOne(key, entry, edit.target, edit.prop)
      for (const [key, edit] of this.texts) if (edit.node === node && edit.entry === entry) {
        const current = textRuns(this.project.text(entry) ?? '', node)[edit.run]
        if (current) editText(this.project, entry, node, edit.run, current.value, edit.original)
        this.texts.delete(key)
      }
    })
  }
  changed(entry: string, target: Target, prop: string) { return this.edits.has(JSON.stringify(['inline' in target ? entry : '', target, prop])) }
  hasNode(entry: string, node: string) { return [...this.edits.values(), ...this.texts.values()].some(e => e.node === node && e.entry === entry) }
  get canUndo() { return !!this.past.length }
  get canRedo() { return !!this.future.length }
  undo() { const step = this.past.pop(); if (step) { this.restore(step.before); this.future.push(step) } }
  redo() { const step = this.future.pop(); if (step) { this.restore(step.after); this.past.push(step) } }
}
