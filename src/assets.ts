import { Project, resolvePath } from './project.ts'

const mime: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', svg: 'image/svg+xml',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
}

export function previewAssets(project: Project, original = false, sanitizeSvg: (data: Uint8Array) => Uint8Array | undefined = () => undefined) {
  const root = project.root()
  let budget = 32 * 1024 * 1024
  const charge = (size: number) => {
    budget -= size
    if (budget < 0) throw new Error('Preview exceeds the asset expansion limit.')
  }
  const resolve = (base: string, ref: string) => resolvePath(base, ref, root)
  const asset = (base: string, ref: string) => {
    const embedded = /^data:(image\/(?:png|jpeg|gif|webp|avif|x-icon)|font\/(?:woff2?|ttf|otf));base64,([a-z\d+/=\s]+)$/i.exec(ref.trim())
    if (embedded) {
      charge(ref.length)
      return 'data:' + embedded[1].toLowerCase() + ';base64,' + embedded[2].replace(/\s/g, '')
    }
    const path = resolve(base, ref)
    const extension = path?.split('.').pop()?.toLowerCase() ?? ''
    const type = Object.hasOwn(mime, extension) ? mime[extension] : undefined
    let data: Uint8Array | undefined = path && type ? project.read(path, original) : undefined
    if (!data || !type) return ''
    if (extension === 'svg') { charge(data.length); data = sanitizeSvg(data) }
    if (!data) return ''
    charge(data.length * 1.34)
    let binary = ''
    for (let i = 0; i < data.length; i += 8192) binary += String.fromCharCode(...data.subarray(i, i + 8192))
    const fragment = extension === 'svg' ? ref.match(/#([\w-]+)$/)?.[1] : undefined
    return 'data:' + type + ';base64,' + btoa(binary) + (fragment ? '#' + fragment : '')
  }
  const css = (source: string, base: string, seen = new Set<string>()): string => {
    charge(source.length)
    const urls = (text: string) => text.replace(/\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\burl\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi,
      (all, a: string, b: string, c: string) => {
        if (!/^url\(/i.test(all)) return all
        const ref = (a ?? b ?? c ?? '').trim()
        if (/^#[\w-]+$/.test(ref)) return 'url("' + ref + '")'
        return 'url("' + (asset(base, ref) || 'data:,') + '")'
      })
    const imports = /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|@import\s+(?:url\(\s*(['"]?)([^'")]+)\1\s*\)|(['"])(.*?)\3)\s*([^;]*);/gi
    let result = '', offset = 0
    for (const match of source.matchAll(imports)) {
      if (!/^@import/i.test(match[0])) continue
      result += urls(source.slice(offset, match.index))
      offset = match.index! + match[0].length
      const path = resolve(base, (match[2] || match[4] || '').trim())
      if (!path || seen.has(path) || seen.size >= 12 || !/\.css$/i.test(path)) continue
      const text = project.text(path, original)
      if (text === undefined) continue
      const next = new Set(seen); next.add(path)
      let content = css(text, path, next), condition = match[5].trim()
      const layer = condition.match(/^layer(?:\(([\w.-]+)\))?(?=\s|$)/i)
      if (layer) condition = condition.slice(layer[0].length).trim()
      const supports = condition.match(/^supports\(([^()]*(?:\([^()]*\)[^()]*)*)\)/i)
      if (supports) condition = condition.slice(supports[0].length).trim()
      if (condition) content = '@media ' + condition + '{' + content + '}'
      if (supports) {
        const query = supports[1].trim()
        content = '@supports ' + (/^[\w-]+\s*:/.test(query) ? '(' + query + ')' : query) + '{' + content + '}'
      }
      if (layer) content = '@layer' + (layer[1] ? ' ' + layer[1] : '') + '{' + content + '}'
      result += content
    }
    return result + urls(source.slice(offset))
  }
  return { resolve, asset, css, charge }
}
