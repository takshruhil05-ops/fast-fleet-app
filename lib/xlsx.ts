// Writes an Excel file: sheets of text, numbers, dates and live formulas. It knows nothing about trucks.
import { crc32, deflateRawSync } from 'node:zlib';

const FONT = (size: number, colour: string, bold = false) => `<font>${bold ? '<b/>' : ''}<sz val="${size}"/><color rgb="FF${colour}"/><name val="Arial"/><family val="2"/></font>`;
const FILL = (colour: string) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${colour}"/><bgColor indexed="64"/></patternFill></fill>`;
/** Each sheet has a colour of its own, and a pale one for its totals. */
const COLOURS = { green: ['0B6E4F', 'E2F2EA'], blue: ['1B548A', 'E4EEF8'], amber: ['7A4600', 'FFEFD2'] } as const;
type Colour = keyof typeof COLOURS;
const INK = '1D2327', MUTE = '59656D', RED = '9C1C1C';
// Digits are grouped the Indian way: 1,23,45,678.
const MONEY = 164, DATE = 165, LAKHS = 166, COUNT = 1;
/** How a cell looks. `font` and `fill` count within one sheet colour: fonts are title, small, heading, white, normal, bold; fills are none, colour, pale. */
const LOOKS = {
  title: { font: 0 }, note: { font: 1 }, heading: { font: 2 }, head: { font: 3, fill: 1, wrap: true }, headRight: { font: 3, fill: 1, right: true, wrap: true },
  text: { font: 4 }, number: { font: 4, format: COUNT, left: true }, count: { font: 4, format: COUNT, right: true }, date: { font: 4, format: DATE, left: true }, money: { font: 4, format: MONEY, right: true }, bold: { font: 5, format: MONEY, right: true },
  total: { font: 5, fill: 2, line: true }, totalCount: { font: 5, fill: 2, line: true, format: COUNT, right: true }, totalMoney: { font: 5, fill: 2, line: true, format: MONEY, right: true }
} satisfies Record<string, { font: number; fill?: number; format?: number; right?: boolean; left?: boolean; wrap?: boolean; line?: boolean }>;
export type Look = keyof typeof LOOKS;
type Style = { font: number; fill?: number; format?: number; right?: boolean; left?: boolean; wrap?: boolean; line?: boolean };

/** `value` is what a formula comes to, for programs that show a file without working it out. */
export type Cell = { look: Look; value: string | number | null; formula?: string };
export type Sheet = {
  name: string; colour: Colour; widths: number[]; rows: (Cell | null)[][];
  /** The cells of a list that can be filtered, such as 'A5:C20'. */
  filter?: string;
};

// Excel refuses a file with control characters in it.
const escape = (text: string) => text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').toWellFormed().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', LINKS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', PACKAGE = 'http://schemas.openxmlformats.org/package/2006';

/** 1 is A, 27 is AA. */
export const columnName = (n: number): string => n > 26 ? columnName(Math.floor((n - 1) / 26)) + columnName((n - 1) % 26 + 1) : String.fromCharCode(64 + n);
/** Excel counts days from the end of 1899. @param day 'YYYY-MM-DD' */
export const dayNumber = (day: string) => Date.parse(day) / 86_400_000 + 25_569;

const colours = Object.keys(COLOURS) as Colour[], looks = Object.keys(LOOKS) as Look[];
const styleOf = (colour: Colour, look: Look) => 1 + colours.indexOf(colour) * looks.length + looks.indexOf(look);

function styles() {
  const fonts = colours.flatMap(c => [FONT(16, COLOURS[c][0], true), FONT(10, MUTE), FONT(12, COLOURS[c][0], true), FONT(10, 'FFFFFF', true), FONT(10, INK), FONT(10, INK, true)]);
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>', ...colours.flatMap(c => COLOURS[c].map(FILL))];
  const cells = colours.flatMap((_, c) => looks.map(look => {
    const { font, fill = 0, format = 0, right, left, wrap, line }: Style = LOOKS[look], side = right ? ' horizontal="right" indent="1"' : left ? ' horizontal="left"' : '';
    return `<xf numFmtId="${format}" fontId="${1 + c * 6 + font}" fillId="${fill ? 1 + c * 2 + fill : 0}" borderId="${line ? 1 : 0}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment${side} vertical="center"${wrap ? ' wrapText="1"' : ''}/></xf>`;
  }));
  return `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="2"><numFmt numFmtId="${MONEY}" formatCode="[&gt;=10000000]##\\,##\\,##\\,##0;[&gt;=100000]##\\,##\\,##0;#,##0"/><numFmt numFmtId="${DATE}" formatCode="d mmm yyyy"/></numFmts>`
    + `<fonts count="${fonts.length + 1}">${FONT(10, INK)}${fonts.join('')}</fonts><fills count="${fills.length}">${fills.join('')}</fills>`
    + '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top style="thin"><color auto="1"/></top><bottom/><diagonal/></border></borders>'
    + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${cells.length + 1}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>${cells.join('')}</cellXfs>`
    + `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>`
    + `<dxfs count="2"><dxf><font><color rgb="FF${RED}"/></font><numFmt numFmtId="${LAKHS}" formatCode="##\\,##\\,##0"/></dxf><dxf><font><color rgb="FF${RED}"/></font></dxf></dxfs></styleSheet>`;
}

function cellXml(cell: Cell | null, at: string, colour: Colour) {
  if (!cell) return '';
  const { look, value, formula } = cell, start = `<c r="${at}" s="${styleOf(colour, look)}"`, f = formula === undefined ? '' : `<f>${escape(formula)}</f>`;
  if (typeof value === 'number') return `${start}>${f}<v>${value}</v></c>`;
  if (value === null || value === '') return `${start}/>`;
  // Text is written as text, so nothing a person typed can run as a formula.
  return f ? `${start} t="str">${f}<v>${escape(value)}</v></c>` : `${start} t="inlineStr"><is><t xml:space="preserve">${escape(value)}</t></is></c>`;
}
function sheetXml({ colour, widths, rows, filter }: Sheet, first: boolean) {
  const last = `${columnName(widths.length)}${Math.max(1, rows.length)}`, tall = (row: (Cell | null)[]) => row[0]?.look === 'title' ? 26 : row[0]?.look === 'head' ? 30 : 18;
  return `${HEAD}<worksheet xmlns="${MAIN}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${last}"/><sheetViews><sheetView showGridLines="0"${first ? ' tabSelected="1"' : ''} workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="18" customHeight="1"/>`
    + `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    + `<sheetData>${rows.map((row, r) => row.length ? `<row r="${r + 1}" ht="${tall(row)}" customHeight="1">${row.map((cell, c) => cellXml(cell, `${columnName(c + 1)}${r + 1}`, colour)).join('')}</row>` : '').join('')}</sheetData>`
    + (filter ? `<autoFilter ref="${filter}"/>` : '')
    + `<conditionalFormatting sqref="A1:${last}"><cfRule type="cellIs" dxfId="0" priority="1" stopIfTrue="1" operator="lessThan"><formula>-99999.5</formula></cfRule><cfRule type="cellIs" dxfId="1" priority="2" operator="lessThan"><formula>-0.5</formula></cfRule></conditionalFormatting>`
    + '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/></worksheet>';
}

/** Packs files into a zip, which is what an Excel file is. */
function zip(files: [name: string, content: string][]) {
  const parts: Buffer[] = [], list: Buffer[] = [];
  let at = 0;
  for (const [name, content] of files) {
    const path = Buffer.from(name), bytes = Buffer.from(content), packed = deflateRawSync(bytes);
    // Version 2.0, names in UTF-8, deflated, dated 1 January 1980; then the checksum and sizes.
    const about = Buffer.alloc(26);
    [20, 0x0800, 8, 0, 0x21].forEach((n, i) => about.writeUInt16LE(n, i * 2));
    about.writeUInt32LE(crc32(bytes), 10); about.writeUInt32LE(packed.length, 14); about.writeUInt32LE(bytes.length, 18); about.writeUInt16LE(path.length, 22);
    const local = Buffer.concat([Buffer.from('PK\x03\x04'), about, path, packed]), more = Buffer.alloc(14);
    more.writeUInt32LE(at, 10);
    list.push(Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), about, more, path);
    parts.push(local);
    at += local.length;
  }
  const index = Buffer.concat(list), end = Buffer.alloc(18);
  end.writeUInt16LE(files.length, 4); end.writeUInt16LE(files.length, 6); end.writeUInt32LE(index.length, 8); end.writeUInt32LE(at, 12);
  return Buffer.concat([...parts, index, Buffer.from('PK\x05\x06'), end]);
}

export function workbook(sheets: Sheet[]) {
  const type = (path: string, kind: string) => `<Override PartName="/xl/${path}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${kind}+xml"/>`;
  const link = (id: number, kind: string, target: string) => `<Relationship Id="rId${id}" Type="${LINKS}/${kind}" Target="${target}"/>`;
  const absolute = (range: string) => range.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2');
  const filters = sheets.flatMap((s, i) => s.filter ? [`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${escape(s.name)}'!${absolute(s.filter)}</definedName>`] : []);
  return zip([
    ['[Content_Types].xml', `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${type('workbook', 'sheet.main')}${type('styles', 'styles')}${sheets.map((_, i) => type(`worksheets/sheet${i + 1}`, 'worksheet')).join('')}</Types>`],
    ['_rels/.rels', `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${link(1, 'officeDocument', 'xl/workbook.xml')}</Relationships>`],
    ['xl/workbook.xml', `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${LINKS}"><bookViews><workbookView/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${escape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${filters.length ? `<definedNames>${filters.join('')}</definedNames>` : ''}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${sheets.map((_, i) => link(i + 1, 'worksheet', `worksheets/sheet${i + 1}.xml`)).join('')}${link(sheets.length + 1, 'styles', 'styles.xml')}</Relationships>`],
    ['xl/styles.xml', styles()],
    ...sheets.map((s, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s, i === 0)])
  ]);
}
