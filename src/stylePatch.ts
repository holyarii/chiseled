export type StylePatch = { styles: string[]; inline: { id: string; style: string }[] }

export function stylePatch(html: string, attribute: string): StylePatch {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  return {
    styles: [...doc.querySelectorAll('style')].map(el => el.textContent ?? ''),
    inline: [...doc.querySelectorAll('[' + attribute + '][style]')].map(el => ({
      id: el.getAttribute(attribute)!, style: el.getAttribute('style')!,
    })),
  }
}
