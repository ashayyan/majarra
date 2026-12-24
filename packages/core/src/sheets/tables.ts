import { type Box, boxName, parseBox, sameName } from './address.js';
import type { Parts } from './parts.js';
import { attr, child, childrenOf, withAttr, XmlEdits, type XmlNode } from './xml.js';

/** One table of a sheet, as its own part describes it. */
export interface Table {
  readonly part: string;
  readonly name: string;
  readonly box: Box;
  readonly header: boolean;
  readonly totals: boolean;
  readonly columns: readonly string[];
  readonly root: XmlNode;
}

const LINE = /_x000[aA]_/g;
const known = new WeakMap<Parts, Map<string, readonly Table[]>>();

export function tablesOf(parts: Parts, sheetPart: string): readonly Table[] {
  let sheets = known.get(parts);
  if (!sheets) known.set(parts, (sheets = new Map()));
  let tables = sheets.get(sheetPart);
  if (!tables) {
    tables = parts.relations(sheetPart).flatMap(({ type, target }) => {
      const root = type === 'table' ? parts.root(target) : null;
      const box = root && parseBox(attr(root.open, 'ref') ?? '');
      if (!root || !box) return [];
      return [
        {
          part: target,
          name: attr(root.open, 'displayName') ?? attr(root.open, 'name') ?? '',
          box,
          header: attr(root.open, 'headerRowCount') !== '0',
          totals: Number(attr(root.open, 'totalsRowCount') ?? 0) > 0,
          columns: childrenOf(child(root, 'tableColumns'), 'tableColumn').map((n) => (attr(n.open, 'name') ?? '').replace(LINE, '\n')),
          root,
        },
      ];
    });
    sheets.set(sheetPart, tables);
  }
  return tables;
}

/** The table with this name, on any sheet. */
export function tableNamed(parts: Parts, sheets: readonly { readonly name: string; readonly part: string }[], name: string): { table: Table; sheet: string } | null {
  for (const sheet of sheets) {
    const table = tablesOf(parts, sheet.part).find((t) => sameName(t.name, name));
    if (table) return { table, sheet: sheet.name };
  }
  return null;
}

/** The table's text with it covering other cells, its filter included. */
export function resizeTable(text: string, table: Table, box: Box): string {
  const edits = new XmlEdits(text);
  edits.open(table.root, withAttr(table.root.open, 'ref', boxName(box)));
  const filter = child(table.root, 'autoFilter');
  if (filter) edits.open(filter, withAttr(filter.open, 'ref', boxName({ ...box, r2: table.totals ? box.r2 - 1 : box.r2 })));
  return edits.toString();
}

/** The table's text with another name for column `i`, counted from 0. */
export function renameColumn(text: string, table: Table, i: number, name: string): string {
  const node = childrenOf(child(table.root, 'tableColumns'), 'tableColumn')[i];
  if (!node) return text;
  const edits = new XmlEdits(text);
  edits.open(node, withAttr(node.open, 'name', name.replace(/\r\n?|\n/g, '_x000a_')));
  return edits.toString();
}
