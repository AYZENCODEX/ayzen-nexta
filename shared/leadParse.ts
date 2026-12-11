// shared/leadParse.ts — turn pasted text / CSV into raw lead rows. Pure: used by the server (routes/leads.ts) AND the client preview.
// It only DETECTS what a cell looks like. Real validation + E.164 normalisation stays in db/queries/leads.ts (importLeads).

/** Same shape as `RawLeadRow` in db/queries/leads.ts (declared here so the client never imports db code). */
export type ParsedLeadRow = { phone: string | null; username: string | null };

export const MAX_LEAD_ROWS = 2000;

export class LeadParseError extends Error {
  constructor(public code: 'too_many_rows', message: string) {
    super(message);
    this.name = 'LeadParseError';
  }
}

export type CellKind = 'phone' | 'username' | 'junk';

const HEADER_CELL = /^(phone|number|mobile|username|user|telegram)(\s+(number|no\.?|name))?$/i;
const PHONE_CELL = /^\+?[\d\s-]+$/;
const BARE_USERNAME = /^[a-z][a-z0-9_]*$/i;

/** One cell -> what is it? `@name` / `t.me/...` -> username; digits with optional + space - -> phone; letters+_ -> username; else junk. */
export function classifyCell(cell: string): CellKind {
  const c = cell.trim();
  if (!c) return 'junk';
  if (c.startsWith('@') || /t\.me\//i.test(c)) return 'username';
  if (PHONE_CELL.test(c) && /\d/.test(c)) return 'phone';
  if (BARE_USERNAME.test(c)) return 'username';
  return 'junk';
}

/** Split one line on `,` `;` tab or 2+ spaces. Strips CSV quotes. */
function splitLine(line: string): string[] {
  return line
    .split(/[,;\t]|\s{2,}/)
    .map((c) => c.trim().replace(/^"(.*)"$/, '$1').trim())
    .filter((c) => c !== '');
}

/**
 * Parse pasted text. One line = one lead (phone and/or username).
 * A line with several phones or usernames yields one row per extra value.
 * Throws LeadParseError when there are more than MAX_LEAD_ROWS rows.
 */
export function parseLeadText(text: string): { rows: ParsedLeadRow[]; headerDetected: boolean } {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const rows: ParsedLeadRow[] = [];
  let headerDetected = false;
  let seenContent = false;

  for (const line of lines) {
    if (!line.trim()) continue;
    const cells = splitLine(line);
    if (cells.length === 0) continue;

    if (!seenContent) {
      seenContent = true;
      if (cells.every((c) => HEADER_CELL.test(c))) {
        headerDetected = true;
        continue;
      }
    }

    const phones: string[] = [];
    const usernames: string[] = [];
    for (const cell of cells) {
      const kind = classifyCell(cell);
      if (kind === 'phone') phones.push(cell);
      else if (kind === 'username') usernames.push(cell);
    }
    const n = Math.max(phones.length, usernames.length);
    for (let i = 0; i < n; i++) {
      rows.push({ phone: phones[i] ?? null, username: usernames[i] ?? null });
      if (rows.length > MAX_LEAD_ROWS) {
        throw new LeadParseError('too_many_rows', `Too many rows: the limit is ${MAX_LEAD_ROWS} per import`);
      }
    }
  }
  return { rows, headerDetected };
}
