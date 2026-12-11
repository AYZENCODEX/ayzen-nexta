// client/src/lib/markdown.ts — tiny, dependency-free Markdown subset for the season strategy note.
// Pure: text -> AST. Rendered to React elements by components/Markdown.tsx (never innerHTML, so no XSS).
// Supported: # ## ### headings, paragraphs, - * lists, 1. lists, > quotes, ---, **bold**, *italic*, `code`, [text](https://link).
export type Inline =
  | { t: 'text'; v: string }
  | { t: 'strong' | 'em'; c: Inline[] }
  | { t: 'code'; v: string }
  | { t: 'link'; href: string; c: Inline[] };
export type Block =
  | { t: 'h'; level: 1 | 2 | 3; c: Inline[] }
  | { t: 'p'; c: Inline[] }
  | { t: 'ul' | 'ol'; items: Inline[][] }
  | { t: 'quote'; c: Inline[] }
  | { t: 'hr' };

const SAFE_URL = /^https?:\/\/[^\s<>"']+$/i;
const INLINE = [
  { re: /`([^`]+)`/, make: (m: RegExpExecArray): Inline => ({ t: 'code', v: m[1]! }) },
  { re: /\[([^\]]+)\]\(([^)\s]+)\)/, make: (m: RegExpExecArray): Inline => (SAFE_URL.test(m[2]!) ? { t: 'link', href: m[2]!, c: parseInline(m[1]!) } : { t: 'text', v: m[0] }) },
  { re: /\*\*([^*]+)\*\*/, make: (m: RegExpExecArray): Inline => ({ t: 'strong', c: parseInline(m[1]!) }) },
  { re: /(?<![*\w])\*([^*\s][^*]*)\*(?!\*)/, make: (m: RegExpExecArray): Inline => ({ t: 'em', c: parseInline(m[1]!) }) },
];

export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let rest = src;
  while (rest) {
    let best: { m: RegExpExecArray; make: (m: RegExpExecArray) => Inline } | null = null;
    for (const { re, make } of INLINE) {
      const m = re.exec(rest);
      if (m && (!best || m.index < best.m.index)) best = { m, make };
    }
    if (!best) { out.push({ t: 'text', v: rest }); break; }
    if (best.m.index > 0) out.push({ t: 'text', v: rest.slice(0, best.m.index) });
    out.push(best.make(best.m));
    rest = rest.slice(best.m.index + best.m[0].length);
  }
  return out;
}

export function parseMarkdown(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: { t: 'ul' | 'ol'; items: Inline[][] } | null = null;
  const flushPara = () => { if (para.length) { blocks.push({ t: 'p', c: parseInline(para.join(' ')) }); para = []; } };
  const flushList = () => { if (list) { blocks.push(list); list = null; } };
  for (const raw of lines) {
    const line = raw.trimEnd();
    let m: RegExpExecArray | null;
    if (!line.trim()) { flushPara(); flushList(); continue; }
    if ((m = /^(#{1,3})\s+(.+)$/.exec(line))) { flushPara(); flushList(); blocks.push({ t: 'h', level: m[1]!.length as 1 | 2 | 3, c: parseInline(m[2]!.trim()) }); continue; }
    if (/^(-{3,}|\*{3,})$/.test(line.trim())) { flushPara(); flushList(); blocks.push({ t: 'hr' }); continue; }
    if ((m = /^>\s?(.*)$/.exec(line))) { flushPara(); flushList(); blocks.push({ t: 'quote', c: parseInline(m[1]!) }); continue; }
    if ((m = /^\s*[-*]\s+(.+)$/.exec(line))) { flushPara(); if (list?.t !== 'ul') { flushList(); list = { t: 'ul', items: [] }; } list.items.push(parseInline(m[1]!)); continue; }
    if ((m = /^\s*\d+[.)]\s+(.+)$/.exec(line))) { flushPara(); if (list?.t !== 'ol') { flushList(); list = { t: 'ol', items: [] }; } list.items.push(parseInline(m[1]!)); continue; }
    flushList();
    para.push(line.trim());
  }
  flushPara(); flushList();
  return blocks;
}
