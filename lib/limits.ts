// The limits as the owner set them, or the usual ones until then.
import type { Queryable } from './db.ts';
import { USUAL, type Limits } from './limit-rules.js';

export async function loadLimits(q: Queryable): Promise<Limits> {
  const { id: _, ...saved } = (await q.query<Limits & { id: number }>('SELECT * FROM review_limits ORDER BY id LIMIT 1')).rows[0] ?? { ...USUAL, id: 0 };
  return saved;
}
