// Opens an Excel file for the tests: unpacks it, and works out every formula again without looking at the saved results.
import assert from 'node:assert/strict';
import { crc32, inflateRawSync } from 'node:zlib';

export function unzip(file: Buffer) {
  const end = file.lastIndexOf(Buffer.from('PK\x05\x06')), files = new Map<string, string>();
  let at = file.readUInt32LE(end + 16);
  for (let left = file.readUInt16LE(end + 10); left > 0; left--) {
    assert.equal(file.readUInt32LE(at), 0x02014b50);
    const crc = file.readUInt32LE(at + 16), size = file.readUInt32LE(at + 20), nameSize = file.readUInt16LE(at + 28), local = file.readUInt32LE(at + 42);
    assert.equal(file.readUInt32LE(local), 0x04034b50);
    const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28), bytes = inflateRawSync(file.subarray(start, start + size));
    assert.equal(crc32(bytes), crc);
    files.set(file.toString('utf8', at + 46, at + 46 + nameSize), bytes.toString());
    at += 46 + nameSize + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32);
  }
  return files;
}
type Value = string | number | null;
type Cell = { value: Value; formula: string | null };
const plain = (xml: string) => xml.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const columnOf = (letters: string) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);

export type Sheet = { cells: Map<string, Cell>; rows: Value[][]; /** The row where the first cell says this, counted from 1. */ find: (first: string) => number; at: (cell: string) => Value };
/** Every sheet by name. */
export function readBook(file: Buffer) {
  const files = unzip(file), sheets = new Map<string, Sheet>();
  [...files.get('xl/workbook.xml')!.matchAll(/<sheet name="([^"]+)"/g)].forEach(([, name], i) => {
    const cells = new Map<string, Cell>(), rows: Value[][] = [];
    for (const [, ref, letters, row, attributes, body] of files.get(`xl/worksheets/sheet${i + 1}.xml`)!.matchAll(/<c r="(([A-Z]+)(\d+))"([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)) {
      const text = /<t[^>]*>(.*?)<\/t>/s.exec(body ?? '')?.[1], saved = /<v>(.*?)<\/v>/.exec(body ?? '')?.[1], formula = /<f>(.*?)<\/f>/s.exec(body ?? '')?.[1];
      const value = text !== undefined ? plain(text) : saved === undefined ? null : attributes!.includes('t="str"') ? plain(saved) : Number(saved);
      cells.set(ref!, { value, formula: formula === undefined ? null : plain(formula) });
      (rows[Number(row) - 1] ??= [])[columnOf(letters!) - 1] = value;
    }
    const find = (first: string) => { const found = rows.findIndex(r => r?.[0] === first); assert.notEqual(found, -1, `${name} has no row "${first}"`); return found + 1; };
    sheets.set(plain(name!), { cells, rows, find, at: cell => cells.get(cell)?.value ?? null });
  });
  return sheets;
}

/** What a cell comes to when its formula, and those it rests on, are worked out afresh. Knows only what the report uses. */
export function calculate(sheets: Map<string, Sheet>, sheet: string, cell: string): Value {
  const { value, formula } = sheets.get(sheet)!.cells.get(cell) ?? { value: null, formula: null };
  if (formula === null) return value;
  const one = (s: string, c: string) => calculate(sheets, s, c);
  const range = (s: string, a: string, b: string) => {
    const [, from, top] = /([A-Z]+)(\d+)/.exec(a)!, [, , bottom] = /([A-Z]+)(\d+)/.exec(b)!, last = /[A-Z]+/.exec(b)![0], list: Value[] = [];
    for (let row = Number(top); row <= Number(bottom); row++) for (let c = columnOf(from!); c <= columnOf(last); c++) list.push(one(s, `${String.fromCharCode(64 + c)}${row}`));
    return list;
  };
  const total = (list: Value[]) => list.reduce<number>((sum, v) => sum + (typeof v === 'number' ? v : 0), 0);
  const same = (a: Value, b: Value) => typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : a === b;
  /** As Excel reads a condition: capitals do not matter, * stands for anything, <> means not, and a text that looks like a number equals that number. */
  const fits = (value: Value, wanted: Value): boolean => {
    if (typeof wanted !== 'string') return value === wanted;
    if (wanted.startsWith('<>')) return !fits(value, wanted.slice(2));
    if (wanted !== '' && !Number.isNaN(Number(wanted))) return value !== null && Number(value) === Number(wanted);
    return new RegExp(`^${wanted.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'is').test(String(value ?? ''));
  };
  const matching = (pairs: unknown[]) => (_: unknown, i: number) => { for (let p = 0; p < pairs.length; p += 2) if (!fits((pairs[p] as Value[])[i]!, pairs[p + 1] as Value)) return false; return true; };
  const known = {
    one, range, SUM: total, SUBTOTAL: (_: number, list: Value[]) => total(list), INT: Math.floor, ROUND: (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places,
    SUMIFS: (list: Value[], ...pairs: unknown[]) => total(list.filter(matching(pairs))), COUNTIFS: (...pairs: unknown[]) => (pairs[0] as Value[]).filter(matching(pairs)).length,
    // Marks the cells that are, or are not, exactly this. `--(cells=value)` in the file.
    FLAGS: (list: Value[], sign: string, wanted: Value) => list.map(v => Number(same(v, wanted) === (sign === '='))),
    SUMPRODUCT: (...lists: Value[][]) => lists[0]!.reduce<number>((sum, _, i) => sum + lists.reduce((all, list) => all * (typeof list[i] === 'number' ? list[i] : 0), 1), 0),
    IF: (test: boolean, yes: Value, no: Value) => test ? yes : no
  };
  const script = formula.replace(/--\(([^()]+?)(=|<>)([^()]+)\)/g, 'FLAGS($1,"$2",$3)').replace(/"[^"]*"|(?:(?:'([^']+)'|([A-Za-z]+))!)?\$?([A-Z]{1,2})\$?(\d+)(?::\$?([A-Z]{1,2})\$?(\d+))?|=/g, (all, quoted, bare, a, b, c, d) =>
    all.startsWith('"') ? all : all === '=' ? '===' : c ? `range(${JSON.stringify(quoted ?? bare ?? sheet)},"${a}${b}","${c}${d}")` : `one(${JSON.stringify(quoted ?? bare ?? sheet)},"${a}${b}")`);
  return new Function(...Object.keys(known), `return ${script}`)(...Object.values(known)) as Value;
}
