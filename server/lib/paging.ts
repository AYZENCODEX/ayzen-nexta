import { z } from 'zod';

/** `?page=1&pageSize=20` (pageSize capped at 100). */
export const pagingQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
