import type { CELL_FORMATS, CellIn } from '@majarra/shared';
import { writeZip } from '../documents/zip.js';
import { XmlCells } from './cell-xml.js';
import { sheetNameProblem } from './change.js';
import { formatCode } from './edit.js';
import { NEW_STYLES, Styles } from './styles.js';
import { toCharacters } from './workbook.js';
import { escapeAttr } from './xml.js';

/** One sheet of a workbook made from nothing. */
export interface NewSheet {
  readonly name: string;
  readonly header?: readonly string[];
  readonly rows: readonly (readonly CellIn[])[];
  readonly columns?: readonly { readonly format?: (typeof CELL_FORMATS)[number] | undefined; readonly currency?: string | undefined; readonly width?: number | undefined }[];
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RELATIONS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

/** A column without a width of its own is made wide enough for its longest line, within reason. */
const WIDTH_USUAL = 9;
const WIDTH_LONGEST = 60;

/** A new .xlsx with these sheets. Throws when a sheet's name is not one Excel takes. */
export function newWorkbook(sheets: readonly NewSheet[]): Uint8Array {
  let styles = new Styles(NEW_STYLES);
  const codec = new XmlCells('', () => [], new Set(), false);
  const look = (change: { code?: string; bold?: boolean }): number => {
    const made = styles.with(0, change);
    ({ styles } = made);
    return made.s;
  };
  const parts = sheets.map((sheet, i) => {
    const problem = sheetNameProblem(sheet.name, sheets.slice(0, i).map((s) => s.name));
    if (problem) throw new Error(problem);
    const looks = (sheet.columns ?? []).map(({ format, currency }) => {
      const code = format === undefined ? undefined : formatCode(format, currency);
      return look(code == null ? {} : { code });
    });
    const longest: number[] = [];
    const line = (cells: readonly CellIn[], n: number, s: (c: number) => number): string => {
      const text = cells.map((v, c) => {
        if (v === null) return '';
        const length = typeof v === 'object' ? 0 : Math.max(...String(v).split('\n').map((t) => t.length));
        longest[c] = Math.max(longest[c] ?? 0, length);
        return codec.make(n, c + 1, s(c), v, undefined).raw;
      });
      return `<row r="${String(n)}">${text.join('')}</row>`;
    };
    const bold = sheet.header ? look({ bold: true }) : 0;
    const top = sheet.header ? 1 : 0;
    const rows = [...(sheet.header ? [line(sheet.header, 1, () => bold)] : []), ...sheet.rows.map((row, r) => line(row, r + 1 + top, (c) => looks[c] ?? 0))];
    const cols = Array.from({ length: Math.max(longest.length, sheet.columns?.length ?? 0) }, (_, c) => {
      const px = sheet.columns?.[c]?.width;
      const width = px === undefined ? Math.min(WIDTH_LONGEST, (longest[c] ?? 0) + 2) : toCharacters(px);
      const s = looks[c] ?? 0;
      if (px === undefined && width <= WIDTH_USUAL && s === 0) return '';
      return `<col min="${String(c + 1)}" max="${String(c + 1)}" width="${String(px === undefined ? Math.max(WIDTH_USUAL, width) : width)}"${s ? ` style="${String(s)}"` : ''} customWidth="1"/>`;
    }).join('');
    const view = `<sheetViews><sheetView${i === 0 ? ' tabSelected="1"' : ''} workbookViewId="0">${sheet.header ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/>' : ''}</sheetView></sheetViews>`;
    return `${XML}<worksheet xmlns="${MAIN}">${view}${cols ? `<cols>${cols}</cols>` : ''}<sheetData>${rows.join('')}</sheetData></worksheet>`;
  });
  const n = (i: number) => String(i + 1);
  const override = (part: string, type: string) => `<Override PartName="/xl/${part}" ContentType="${TYPE}.${type}+xml"/>`;
  const relation = (id: string, type: string, target: string) => `<Relationship Id="${id}" Type="${RELATIONS}/${type}" Target="${target}"/>`;
  const files: Record<string, string> = {
    '[Content_Types].xml': `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${override('workbook.xml', 'sheet.main')}${override('styles.xml', 'styles')}${sheets.map((_, i) => override(`worksheets/sheet${n(i)}.xml`, 'worksheet')).join('')}</Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="${PACKAGE}/relationships">${relation('rId1', 'officeDocument', 'xl/workbook.xml')}</Relationships>`,
    'xl/workbook.xml': `${XML}<workbook xmlns="${MAIN}" xmlns:r="${RELATIONS}"><bookViews><workbookView/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${escapeAttr(s.name)}" sheetId="${n(i)}" r:id="rId${n(i)}"/>`).join('')}</sheets><calcPr calcCompleted="0" fullCalcOnLoad="1"/></workbook>`,
    'xl/_rels/workbook.xml.rels': `${XML}<Relationships xmlns="${PACKAGE}/relationships">${sheets.map((_, i) => relation(`rId${n(i)}`, 'worksheet', `worksheets/sheet${n(i)}.xml`)).join('')}${relation(`rId${n(sheets.length)}`, 'styles', 'styles.xml')}</Relationships>`,
    'xl/styles.xml': styles.text,
    ...Object.fromEntries(parts.map((text, i) => [`xl/worksheets/sheet${n(i)}.xml`, text])),
  };
  return writeZip(Object.entries(files).map(([name, text]) => ({ name, data: Buffer.from(text) })));
}
