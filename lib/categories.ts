// Expense categories: an editable list with Hindi names.
import { Bad } from './bad.ts';
import type { Queryable } from './db.ts';
import { text, type Input } from './read.ts';
import type { Values } from './records.ts';

/** 'monthly' costs, such as insurance, are not single expenses: they are spread over the months they cover. */
export type Category = { id: number; kind: 'trip' | 'truck' | 'monthly'; name: string; hindi: string | null; no_receipt: boolean };

export const categories = async (q: Queryable) => (await q.query<Category>('SELECT * FROM category ORDER BY id')).rows;

/** The kind is chosen once: saved expenses already count by it. */
export function readCategory(input: Input, isNew: boolean): Values {
  const name = text(input.name), hindi = text(input.hindi);
  if (!name || name.length > 60) throw new Bad('Enter the category\'s name, up to 60 letters.');
  if (hindi.length > 60) throw new Bad('Enter the Hindi name in up to 60 letters.');
  if (!isNew) return { name, hindi: hindi || null };
  if (input.kind !== 'trip' && input.kind !== 'truck') throw new Bad('Choose a trip or a truck cost.');
  return { kind: input.kind, name, hindi: hindi || null };
}
