/** In-app paths only (same rule as server/lib/safeLink.ts): '/intern/reports' ok, '//x', 'https://x', 'javascript:' -> null. */
export function safeLink(link: string | null | undefined): string | null {
  if (!link) return null;
  return /^\/(?![/\\])\S*$/.test(link) && link.length <= 300 ? link : null;
}
