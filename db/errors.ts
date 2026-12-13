export type DomainCode = 'not_found' | 'forbidden' | 'conflict' | 'unprocessable' | 'bad_request' | 'manager_full' | 'too_many_unworked' | 'payload_too_large';
const HTTP: Record<DomainCode, number> = { not_found: 404, forbidden: 403, conflict: 409, unprocessable: 422, bad_request: 400, manager_full: 409, too_many_unworked: 409, payload_too_large: 413 };
/** Thrown by db/queries/*. server error-handler maps it to {error:{code,message}} with `status`. */
export class DomainError extends Error {
  readonly status: number;
  constructor(public code: DomainCode, message: string) { super(message); this.status = HTTP[code]; }
}
