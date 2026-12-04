/** Normalize only web URLs, both where text is decorated and at the native boundary. */
export function noteWebUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || /[\s\u0000-\u001f\u007f\\]/.test(raw)) return null;
  const text = /^www\./i.test(raw) ? `https://${raw}` : raw;
  if (!/^https?:\/\/[^/]/i.test(text)) return null;
  try {
    const url = new URL(text);
    return url.hostname && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export function noteLinks(text: string) {
  const links: { from: number; to: number; url: string }[] = [];
  for (const m of text.matchAll(/(?<![\w@])(?:https?:\/\/|www\.)[^\s<>"'`，。！？；：、【】《》「」『』（）“”‘’]+/gi)) {
    let value = m[0].replace(/[.,;:!?]+$/, '');
    for (const [open,close] of [['(',')'],['[',']']]) {
      let excess = value.split(close).length - value.split(open).length;
      while (excess-- > 0 && value.endsWith(close)) value = value.slice(0,-1);
    }
    const url = noteWebUrl(value);
    if (url) links.push({ from:m.index!, to:m.index!+value.length, url });
  }
  return links;
}
