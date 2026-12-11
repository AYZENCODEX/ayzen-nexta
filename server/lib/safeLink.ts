// server/lib/safeLink.ts — notification links are in-app paths only.
/** '/intern/reports' ok. '//evil.com', '/\evil', 'https://…', 'javascript:…', spaces, > 300 chars -> null. */
export function safeLink(link: string | null | undefined): string | null {
  if (!link) return null;
  return /^\/(?![/\\])\S*$/.test(link) && link.length <= 300 ? link : null;
}
