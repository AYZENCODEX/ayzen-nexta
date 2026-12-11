import { Fragment, type ReactNode } from 'react';
import { parseMarkdown, type Block, type Inline } from '../lib/markdown';

function inline(nodes: Inline[]): ReactNode {
  return nodes.map((n, i) => {
    switch (n.t) {
      case 'text': return <Fragment key={i}>{n.v}</Fragment>;
      case 'strong': return <strong key={i}>{inline(n.c)}</strong>;
      case 'em': return <em key={i}>{inline(n.c)}</em>;
      case 'code': return <code key={i} className="rounded bg-gray-100 px-1 text-[0.9em]">{n.v}</code>;
      case 'link': return <a key={i} href={n.href} target="_blank" rel="noopener noreferrer" className="text-emerald-700 underline">{inline(n.c)}</a>;
    }
  });
}
const HEAD = { 1: 'text-lg font-semibold', 2: 'text-base font-semibold', 3: 'text-sm font-semibold' } as const;

function block(b: Block, i: number): ReactNode {
  switch (b.t) {
    case 'h': return <p key={i} role="heading" aria-level={b.level + 1} className={`mt-3 first:mt-0 ${HEAD[b.level]}`}>{inline(b.c)}</p>;
    case 'p': return <p key={i} className="mt-2 first:mt-0">{inline(b.c)}</p>;
    case 'ul': return <ul key={i} className="mt-2 list-disc space-y-1 pl-5">{b.items.map((it, j) => <li key={j}>{inline(it)}</li>)}</ul>;
    case 'ol': return <ol key={i} className="mt-2 list-decimal space-y-1 pl-5">{b.items.map((it, j) => <li key={j}>{inline(it)}</li>)}</ol>;
    case 'quote': return <blockquote key={i} className="mt-2 border-l-4 pl-3 text-gray-600">{inline(b.c)}</blockquote>;
    case 'hr': return <hr key={i} className="my-3" />;
  }
}

/** Safe Markdown view (builds React elements; raw HTML in the text is shown as text). */
export function Markdown({ text, empty = 'Nothing here yet.' }: { text: string | null | undefined; empty?: string }) {
  const blocks = parseMarkdown(text ?? '');
  if (!blocks.length) return <p className="text-sm text-gray-500">{empty}</p>;
  return <div className="text-sm leading-relaxed text-gray-800">{blocks.map(block)}</div>;
}
