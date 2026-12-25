import { isDateFormat } from './number-format.js';
import { attr, child, childrenOf, escapeAttr, isTrue, parseXml, withAttr, XmlEdits, type XmlNode } from './xml.js';

/** The formats Excel knows by number alone, as they read on an English PC. */
const BUILT_IN: Readonly<Record<number, string>> = {
  0: 'General',
  1: '0',
  2: '0.00',
  3: '#,##0',
  4: '#,##0.00',
  5: '"$"#,##0_);\\("$"#,##0\\)',
  6: '"$"#,##0_);[Red]\\("$"#,##0\\)',
  7: '"$"#,##0.00_);\\("$"#,##0.00\\)',
  8: '"$"#,##0.00_);[Red]\\("$"#,##0.00\\)',
  9: '0%',
  10: '0.00%',
  11: '0.00E+00',
  12: '# ?/?',
  13: '# ??/??',
  14: 'm/d/yyyy',
  15: 'd-mmm-yy',
  16: 'd-mmm',
  17: 'mmm-yy',
  18: 'h:mm AM/PM',
  19: 'h:mm:ss AM/PM',
  20: 'h:mm',
  21: 'h:mm:ss',
  22: 'm/d/yyyy h:mm',
  37: '#,##0_);\\(#,##0\\)',
  38: '#,##0_);[Red]\\(#,##0\\)',
  39: '#,##0.00_);\\(#,##0.00\\)',
  40: '#,##0.00_);[Red]\\(#,##0.00\\)',
  41: '_(* #,##0_);_(* \\(#,##0\\);_(* "-"_);_(@_)',
  42: '_("$"* #,##0_);_("$"* \\(#,##0\\);_("$"* "-"_);_(@_)',
  43: '_(* #,##0.00_);_(* \\(#,##0.00\\);_(* "-"??_);_(@_)',
  44: '_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)',
  45: 'mm:ss',
  46: '[h]:mm:ss',
  47: 'mm:ss.0',
  48: '##0.0E+0',
  49: '@',
};

export interface Look {
  readonly code: string;
  readonly bold: boolean;
  readonly date: boolean;
}

const PLAIN: Look = { code: 'General', bold: false, date: false };

/** What a file made from nothing starts with, and what one without styles gets. */
export const NEW_STYLES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="1"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

const isBold = (font: XmlNode | undefined): boolean => {
  const b = child(font, 'b');
  return b !== undefined && (attr(b.open, 'val') === undefined || isTrue(attr(b.open, 'val')));
};

/** The looks of a workbook. Adding one gives a new `Styles`; every look that was there keeps its number. */
export class Styles {
  readonly #root: XmlNode | null;
  readonly #codes = new Map<number, string>();
  readonly #fonts: XmlNode[];
  readonly #looks: XmlNode[];
  readonly #read = new Map<number, Look>();

  constructor(readonly text: string) {
    this.#root = parseXml(text);
    for (const node of childrenOf(child(this.#root, 'numFmts'), 'numFmt')) this.#codes.set(Number(attr(node.open, 'numFmtId')), attr(node.open, 'formatCode') ?? 'General');
    this.#fonts = childrenOf(child(this.#root, 'fonts'), 'font');
    this.#looks = childrenOf(child(this.#root, 'cellXfs'), 'xf');
  }

  get ok(): boolean {
    return this.#looks.length > 0;
  }

  look(s: number): Look {
    let look = this.#read.get(s);
    if (!look) {
      const xf = this.#looks[s];
      const id = Number(attr(xf?.open ?? '', 'numFmtId') ?? 0);
      const code = this.#codes.get(id) ?? BUILT_IN[id] ?? 'General';
      look = xf ? { code, bold: isBold(this.#fonts[Number(attr(xf.open, 'fontId') ?? 0)]), date: isDateFormat(code) } : PLAIN;
      this.#read.set(s, look);
    }
    return look;
  }

  /** Look `s` with another format or weight, and its number. */
  with(s: number, change: { readonly code?: string; readonly bold?: boolean }): { styles: Styles; s: number } {
    const now = this.look(s);
    const code = change.code ?? now.code;
    const bold = change.bold ?? now.bold;
    const xf = this.#looks[s] ?? this.#looks[0];
    if (!xf || (code === now.code && bold === now.bold)) return { styles: this, s };
    let { styles } = { styles: this as Styles };
    let open = xf.open;
    if (code !== now.code) {
      const format = styles.format(code);
      styles = format.styles;
      open = withAttr(withAttr(open, 'numFmtId', format.id), 'applyNumberFormat', 1);
    }
    if (bold !== now.bold) {
      const font = styles.weight(Number(attr(xf.open, 'fontId') ?? 0), bold);
      styles = font.styles;
      open = withAttr(withAttr(open, 'fontId', font.id), 'applyFont', 1);
    }
    const added = styles.append('cellXfs', open + this.text.slice(xf.start + xf.open.length, xf.end));
    return { styles: added.styles, s: added.index };
  }

  private format(code: string): { styles: Styles; id: number } {
    const known = [...this.#codes, ...Object.entries(BUILT_IN).map(([id, c]) => [Number(id), c] as const)].find(([, c]) => c === code);
    if (known) return { styles: this, id: known[0] };
    const id = Math.max(163, ...this.#codes.keys()) + 1;
    const root = this.#root;
    const p = root ? (/^<([^\s/>:]+:)/.exec(root.open)?.[1] ?? '') : '';
    const entry = `<${p}numFmt numFmtId="${String(id)}" formatCode="${escapeAttr(code)}"/>`;
    if (child(root, 'numFmts')) return { styles: this.append('numFmts', entry).styles, id };
    const at = root?.innerStart ?? 0;
    return { styles: new Styles(`${this.text.slice(0, at)}<${p}numFmts count="1">${entry}</${p}numFmts>${this.text.slice(at)}`), id };
  }

  private weight(fontId: number, bold: boolean): { styles: Styles; id: number } {
    const font = this.#fonts[fontId];
    const p = /^<([^\s/>:]+:)/.exec(font?.open ?? '')?.[1] ?? '';
    const inner = (font?.children ?? []).filter((n) => n.name !== 'b').map((n) => this.text.slice(n.start, n.end));
    // Weight comes first in a font; Excel reads the parts in their fixed order.
    const added = this.append('fonts', `<${p}font>${bold ? `<${p}b/>` : ''}${inner.join('')}</${p}font>`);
    return { styles: added.styles, id: added.index };
  }

  /** Puts an entry at the end of a list, unless the list has the same one. */
  private append(list: string, entry: string): { styles: Styles; index: number } {
    const node = child(this.#root, list);
    if (!node) return { styles: this, index: 0 };
    const same = node.children.findIndex((n) => this.text.slice(n.start, n.end) === entry);
    if (same >= 0) return { styles: this, index: same };
    const edits = new XmlEdits(this.text);
    edits.open(node, withAttr(node.open, 'count', node.children.length + 1));
    edits.replace(node.innerEnd, node.innerEnd, entry);
    return { styles: new Styles(edits.toString()), index: node.children.length };
  }
}
