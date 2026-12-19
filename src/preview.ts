import DOMPurify from 'dompurify'
import { Project } from './project'
import { previewAssets } from './assets'
import { annotate } from './editing'
import { previewBridge, type BridgeConfig } from './bridge'

const policy = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
const svgTags = ['svg','g','path','rect','circle','ellipse','line','polyline','polygon','text','tspan','defs','lineargradient','radialgradient','stop','clippath','title','desc']
const svgAttrs = ['xmlns','viewbox','preserveaspectratio','width','height','x','y','x1','y1','x2','y2','cx','cy','r','rx','ry','d','points','fill','fill-rule','fill-opacity','stroke','stroke-width','stroke-linecap','stroke-linejoin','stroke-opacity','opacity','transform','id','offset','stop-color','stop-opacity','gradientunits','gradienttransform','clip-path','font-size','text-anchor']

function sanitizeSvg(data: Uint8Array) {
  const svg = DOMPurify.sanitize(new TextDecoder().decode(data), {
    RETURN_DOM: true,
    ALLOWED_TAGS: svgTags, ALLOWED_ATTR: svgAttrs,
    ALLOW_DATA_ATTR: false,
  })
  const root = svg?.querySelector('svg')
  if (!root) return
  for (const element of [root, ...root.querySelectorAll('*')]) {
    for (const attr of [...element.attributes]) {
      // SVG paint references may point to local definitions only.
      if (/[\\<>]/.test(attr.value) || /url\s*\(/i.test(attr.value) && !/^url\(#[a-zA-Z0-9_-]+\)$/.test(attr.value)) element.removeAttribute(attr.name)
    }
  }
  return new TextEncoder().encode(new XMLSerializer().serializeToString(root))
}

export function renderPreview(project: Project, entry: string, original = false, bridge?: BridgeConfig) {
  const { resolve, asset, css, charge } = previewAssets(project, original, sanitizeSvg)
  const raw = project.text(entry, original) ?? ''
  const source = bridge ? annotate(raw, bridge.attribute) : raw
  charge(source.length)
  const doc = DOMPurify.sanitize(source, {
    WHOLE_DOCUMENT: true, RETURN_DOM: true,
    ALLOWED_TAGS: ['html','head','body','title','style','link','div','span','p','a','img','br','hr','h1','h2','h3','h4','h5','h6','section','article','main','header','footer','nav','aside','ul','ol','li','dl','dt','dd','strong','em','b','i','u','s','small','sub','sup','blockquote','pre','code','figure','figcaption','table','thead','tbody','tfoot','tr','th','td','caption','colgroup','col','details','summary','time','mark','address','label','input','button','fieldset','legend','textarea','select','option','picture','source','hgroup','abbr','wbr','del','ins','q','cite','kbd','samp','var','bdi','bdo','ruby','rt','rp','data','meter','progress','output','dialog', ...svgTags],
    ALLOWED_ATTR: ['class','id','style','title','lang','dir','alt','src','srcset','sizes','href','rel','media','width','height','colspan','rowspan','scope','type','value','placeholder','checked','disabled','open','datetime','name','selected','multiple','hidden','role','for','tabindex','loading','decoding','start','reversed','col','span','min','max','step', ...svgAttrs],
    ALLOW_DATA_ATTR: true,
  }) as unknown as HTMLElement
  for (const link of doc.querySelectorAll('link')) {
    const path = resolve(entry, link.getAttribute('href') ?? '')
    const stylesheet = link.getAttribute('rel')?.toLowerCase().split(/\s+/).includes('stylesheet')
    const content = path && /\.css$/i.test(path) && stylesheet ? project.text(path, original) : undefined
    if (content !== undefined && path) {
      const style = doc.ownerDocument.createElement('style')
      if (link.hasAttribute('media')) style.setAttribute('media', link.getAttribute('media')!)
      style.setAttribute('data-resolved', '')
      style.textContent = css(content, path, new Set([path])).replace(/<(?=\/style)/gi, '\\3c ')
      link.replaceWith(style)
    } else link.remove()
  }
  for (const style of doc.querySelectorAll('style')) {
    if (!style.hasAttribute('data-resolved')) {
      style.textContent = css(style.textContent ?? '', entry, new Set()).replace(/<(?=\/style)/gi, '\\3c ')
    }
    style.removeAttribute('data-resolved')
  }
  for (const el of doc.querySelectorAll('*')) {
    if (el.hasAttribute('style')) el.setAttribute('style', css(el.getAttribute('style')!, entry, new Set()))
    const srcset = el.getAttribute('srcset')
    if (srcset !== null) {
      const candidates = /^(?:\s*data:)/i.test(srcset) ? [] : srcset.split(',').flatMap(candidate => {
        const [ref, descriptor, ...rest] = candidate.trim().split(/\s+/)
        if (!ref || rest.length || descriptor && !/^(?:\d+w|(?:\d*\.)?\d+x)$/.test(descriptor)) return []
        const url = asset(entry, ref)
        return url.startsWith('data:image/') ? [url + (descriptor ? ' ' + descriptor : '')] : []
      })
      if (candidates.length && (el.tagName === 'IMG' || el.tagName === 'SOURCE' && el.parentElement?.tagName === 'PICTURE')) {
        el.setAttribute('srcset', candidates.join(', '))
      } else el.removeAttribute('srcset')
    }
    const src = el.getAttribute('src')
    if (src !== null) {
      const url = el.tagName === 'IMG' ? asset(entry, src) : ''
      if (url) el.setAttribute('src', url)
      else el.removeAttribute('src')
    }
    el.removeAttribute('href')
    if (el.namespaceURI === 'http://www.w3.org/2000/svg') {
      for (const attr of [...el.attributes]) {
        if (/[\\<>]/.test(attr.value) || /url\s*\(/i.test(attr.value) && !/^url\(#[\w-]+\)$/.test(attr.value)) el.removeAttribute(attr.name)
      }
    }
  }
  const head = doc.querySelector('head')
  if (!head) throw new Error('Unable to prepare the preview.')
  const meta = doc.ownerDocument.createElement('meta')
  meta.httpEquiv = 'Content-Security-Policy'
  const nonce = bridge ? crypto.randomUUID().replace(/-/g, '') : ''
  meta.content = bridge ? policy.replace("script-src 'none'", "script-src 'nonce-" + nonce + "'") : policy
  head.prepend(meta)
  if (bridge) {
    const script = doc.ownerDocument.createElement('script')
    script.setAttribute('nonce', nonce)
    script.textContent = '(' + previewBridge.toString() + ')(' + JSON.stringify(bridge) + ')'
    doc.querySelector('body')!.append(script)
  }
  const doctype = source.match(/^\s*(?:<!--[\s\S]*?-->\s*)*(<!doctype\s+html(?:\s[^<>]{0,512})?>)/i)?.[1] ?? ''
  return doctype + doc.outerHTML
}
