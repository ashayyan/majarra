import type { DocumentBlock, DocumentFormat, Slide } from '@majarra/shared';
import { writeZip, type ZipPart } from './zip.js';

/**
 * P12-O1: Word, PowerPoint and PDF files written from a document's words, with no outside library:
 * only the parts each format needs, so they open in Word, PowerPoint, LibreOffice and any PDF
 * reader. Arabic and other right-to-left text is marked right to left in Word and PowerPoint. A
 * PDF here uses the built-in Helvetica font, so it takes Latin text only.
 */

export interface DocumentWords {
  readonly title: string;
  readonly blocks?: readonly DocumentBlock[];
  readonly slides?: readonly Slide[];
}

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
export const isRtl = (text: string): boolean => RTL.test(text);

/** Text safe inside XML: the five escapes, and characters XML can't hold left out. */
export function xmlText(text: string): string {
  let kept = '';
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    const ok = code === 0x09 || code === 0x0a || code === 0x0d || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || code >= 0x10000;
    if (ok) kept += ch;
  }
  return kept
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const part = (name: string, xml: string): ZipPart => ({ name, data: Buffer.from(XML + xml, 'utf8') });
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';

function coreProps(title: string): ZipPart {
  return part(
    'docProps/core.xml',
    `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlText(title)}</dc:title><dc:creator>Majarra</dc:creator></cp:coreProperties>`,
  );
}

function rels(name: string, list: readonly { id: string; type: string; target: string }[]): ZipPart {
  return part(name, `<Relationships xmlns="${PKG_REL}">${list.map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${r.target}"/>`).join('')}</Relationships>`);
}

const CT_CORE = '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>';
const CT_DEFAULTS = '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>';
const ROOT_RELS = (main: string) =>
  rels('_rels/.rels', [
    { id: 'rId1', type: `${REL}/officeDocument`, target: main },
    { id: 'rId2', type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', target: 'docProps/core.xml' },
  ]);

// ---- Word ----

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function wRun(text: string, rtl: boolean): string {
  const lines = text.split(/\r?\n/);
  const rPr = rtl ? '<w:rPr><w:rtl/></w:rPr>' : '';
  return lines.map((line, i) => `<w:r>${rPr}${i > 0 ? '<w:br/>' : ''}<w:t xml:space="preserve">${xmlText(line)}</w:t></w:r>`).join('');
}

function wPara(text: string, style?: string, bullet = false): string {
  const rtl = isRtl(text);
  const props = [style ? `<w:pStyle w:val="${style}"/>` : '', bullet ? '<w:ind w:left="720" w:hanging="360"/>' : '', rtl ? '<w:bidi/>' : ''].join('');
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${wRun(bullet ? `\u2022\u00a0${text}` : text, rtl)}</w:p>`;
}

const WORD_STYLES = `<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Arial"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:rPr><w:b/><w:sz w:val="48"/><w:szCs w:val="48"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr></w:style></w:styles>`;

export function writeDocx(words: DocumentWords): Buffer {
  const body = [wPara(words.title, 'Title')];
  for (const block of words.blocks ?? []) {
    if (block.kind === 'heading') body.push(wPara(block.text, block.level === 2 ? 'Heading2' : 'Heading1'));
    else if (block.kind === 'paragraph') body.push(wPara(block.text));
    else for (const item of block.items) body.push(wPara(item, undefined, true));
  }
  const document = `<w:document xmlns:w="${W}" xmlns:r="${REL}"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  return writeZip([
    part(
      '[Content_Types].xml',
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${CT_DEFAULTS}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>${CT_CORE}</Types>`,
    ),
    ROOT_RELS('word/document.xml'),
    rels('word/_rels/document.xml.rels', [{ id: 'rId1', type: `${REL}/styles`, target: 'styles.xml' }]),
    part('word/document.xml', document),
    part('word/styles.xml', WORD_STYLES),
    coreProps(words.title),
  ]);
}

// ---- PowerPoint ----

const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const NS = `xmlns:a="${A}" xmlns:r="${REL}" xmlns:p="${P}"`;
const EMPTY_TREE =
  '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const SLIDE_W = 12192000;
const SLIDE_H = 6858000;

const THEME = `<a:theme xmlns:a="${A}" name="Majarra"><a:themeElements><a:clrScheme name="Majarra"><a:dk1><a:srgbClr val="1B1A2E"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="2E2B4F"/></a:dk2><a:lt2><a:srgbClr val="F4EFE6"/></a:lt2><a:accent1><a:srgbClr val="C9A227"/></a:accent1><a:accent2><a:srgbClr val="3D7EA6"/></a:accent2><a:accent3><a:srgbClr val="5B8C5A"/></a:accent3><a:accent4><a:srgbClr val="B5543C"/></a:accent4><a:accent5><a:srgbClr val="7A5FA8"/></a:accent5><a:accent6><a:srgbClr val="4A9B9B"/></a:accent6><a:hlink><a:srgbClr val="3D7EA6"/></a:hlink><a:folHlink><a:srgbClr val="7A5FA8"/></a:folHlink></a:clrScheme><a:fontScheme name="Majarra"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface="Arial"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface="Arial"/></a:minorFont></a:fontScheme><a:fmtScheme name="Majarra"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;

function aPara(text: string, size: number, bold: boolean, bullet: boolean): string {
  const rtl = isRtl(text);
  const pPr = `<a:pPr${rtl ? ' rtl="1" algn="r"' : ''}${bullet ? ' marL="342900" indent="-342900"' : ''}>${bullet ? '<a:buFont typeface="Arial"/><a:buChar char="\u2022"/>' : '<a:buNone/>'}</a:pPr>`;
  return `<a:p>${pPr}<a:r><a:rPr lang="${rtl ? 'ar-SA' : 'en-US'}" sz="${size}"${bold ? ' b="1"' : ''} dirty="0"/><a:t>${xmlText(text.replace(/\s*\r?\n\s*/g, ' '))}</a:t></a:r></a:p>`;
}

function textBox(id: number, name: string, x: number, y: number, w: number, h: number, paras: string): string {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" rtlCol="0"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paras}</p:txBody></p:sp>`;
}

function slideXml(slide: Slide, first: boolean): string {
  const margin = 609600;
  const width = SLIDE_W - 2 * margin;
  const title = textBox(2, 'Title', margin, first ? 2286000 : 457200, width, first ? 1371600 : 1143000, aPara(slide.title, first ? 4400 : 3200, true, false));
  const bullets = slide.bullets ?? [];
  const body =
    bullets.length > 0
      ? textBox(3, 'Body', margin, first ? 3810000 : 1752600, width, SLIDE_H - (first ? 3810000 : 1752600) - 457200, bullets.map((b) => aPara(b, first ? 2000 : 2000, false, !first)).join(''))
      : '';
  return `<p:sld ${NS}><p:cSld>${EMPTY_TREE}${title}${body}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

export function writePptx(words: DocumentWords): Buffer {
  const slides = words.slides ?? [];
  const slideParts = slides.flatMap((slide, i) => [
    part(`ppt/slides/slide${i + 1}.xml`, slideXml(slide, i === 0)),
    rels(`ppt/slides/_rels/slide${i + 1}.xml.rels`, [{ id: 'rId1', type: `${REL}/slideLayout`, target: '../slideLayouts/slideLayout1.xml' }]),
  ]);
  const presentation = `<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${SLIDE_W}" cy="${SLIDE_H}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  const master = `<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>${EMPTY_TREE}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="3200"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="2000"/></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`;
  const layout = `<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank">${EMPTY_TREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
  const ct = `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${CT_DEFAULTS}<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')}${CT_CORE}</Types>`;
  return writeZip([
    part('[Content_Types].xml', ct),
    ROOT_RELS('ppt/presentation.xml'),
    part('ppt/presentation.xml', presentation),
    rels('ppt/_rels/presentation.xml.rels', [
      { id: 'rId1', type: `${REL}/slideMaster`, target: 'slideMasters/slideMaster1.xml' },
      { id: 'rId2', type: `${REL}/theme`, target: 'theme/theme1.xml' },
      ...slides.map((_, i) => ({ id: `rId${i + 3}`, type: `${REL}/slide`, target: `slides/slide${i + 1}.xml` })),
    ]),
    part('ppt/slideMasters/slideMaster1.xml', master),
    rels('ppt/slideMasters/_rels/slideMaster1.xml.rels', [
      { id: 'rId1', type: `${REL}/slideLayout`, target: '../slideLayouts/slideLayout1.xml' },
      { id: 'rId2', type: `${REL}/theme`, target: '../theme/theme1.xml' },
    ]),
    part('ppt/slideLayouts/slideLayout1.xml', layout),
    rels('ppt/slideLayouts/_rels/slideLayout1.xml.rels', [{ id: 'rId1', type: `${REL}/slideMaster`, target: '../slideMasters/slideMaster1.xml' }]),
    part('ppt/theme/theme1.xml', THEME),
    ...slideParts,
    coreProps(words.title),
  ]);
}

// ---- PDF ----

/** Windows-1252 codes for the characters above Latin-1's control range that PDFs use most. */
const WIN_ANSI: Readonly<Record<string, number>> = {
  '\u20ac': 0x80, '\u201a': 0x82, '\u0192': 0x83, '\u201e': 0x84, '\u2026': 0x85, '\u2020': 0x86, '\u2021': 0x87, '\u02c6': 0x88,
  '\u2030': 0x89, '\u0160': 0x8a, '\u2039': 0x8b, '\u0152': 0x8c, '\u017d': 0x8e, '\u2018': 0x91, '\u2019': 0x92, '\u201c': 0x93,
  '\u201d': 0x94, '\u2022': 0x95, '\u2013': 0x96, '\u2014': 0x97, '\u02dc': 0x98, '\u2122': 0x99, '\u0161': 0x9a, '\u203a': 0x9b,
  '\u0153': 0x9c, '\u017e': 0x9e, '\u0178': 0x9f,
};

/** The characters a PDF here can't show (outside Windows-1252), or none. */
export function pdfUnsupported(text: string): string[] {
  const bad = new Set<string>();
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === '\n' || ch === '\t') continue;
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI[ch] !== undefined) continue;
    bad.add(ch);
  }
  return [...bad];
}

/** A PDF string's bytes, one per character, escaped for a literal string. */
function pdfString(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0x3f;
    const byte = WIN_ANSI[ch] ?? (code <= 0xff ? code : 0x3f);
    const c = String.fromCharCode(byte);
    out += c === '(' || c === ')' || c === '\\' ? `\\${c}` : c;
  }
  return `(${out})`;
}

/** Rough Helvetica widths in thousandths of the size: narrow, wide and the rest. */
function textWidth(text: string, size: number, bold: boolean): number {
  let units = 0;
  for (const ch of text) {
    if ('iljtfI.,;:!|\'"'.includes(ch)) units += 278;
    else if (ch === ' ') units += 278;
    else if ('mwMW'.includes(ch)) units += 833;
    else if (ch >= 'A' && ch <= 'Z') units += 667;
    else units += 556;
  }
  return (units * size * (bold ? 1.05 : 1)) / 1000;
}

function wrap(text: string, size: number, bold: boolean, width: number): string[] {
  const lines: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = '';
    for (const word of raw.split(/\s+/).filter(Boolean)) {
      const next = line === '' ? word : `${line} ${word}`;
      if (line !== '' && textWidth(next, size, bold) > width) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
  }
  return lines;
}

export function writePdf(words: DocumentWords): Buffer {
  const pageW = 595;
  const pageH = 842;
  const margin = 56;
  const width = pageW - 2 * margin;
  const pages: string[][] = [[]];
  let y = pageH - margin;
  const put = (text: string, size: number, bold: boolean, indent = 0, before = 0, after = 6) => {
    y -= before;
    for (const line of wrap(text, size, bold, width - indent)) {
      if (y - size < margin) {
        pages.push([]);
        y = pageH - margin;
      }
      y -= size * 1.25;
      pages[pages.length - 1]?.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${margin + indent} ${y.toFixed(2)} Td ${pdfString(line)} Tj ET`);
    }
    y -= after;
  };
  put(words.title, 22, true, 0, 0, 14);
  for (const block of words.blocks ?? []) {
    if (block.kind === 'heading') put(block.text, block.level === 2 ? 13 : 16, true, 0, 8, 6);
    else if (block.kind === 'paragraph') put(block.text, 11, false);
    else for (const item of block.items) put(`\u2022  ${item}`, 11, false, 12, 0, 3);
  }
  const objects: string[] = [];
  const add = (body: string): number => objects.push(body);
  const catalog = add('');
  const pagesObj = add('');
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const info = add(`<< /Title ${pdfString(words.title)} /Producer (Majarra) >>`);
  const kids: number[] = [];
  for (const ops of pages) {
    const content = ops.join('\n');
    const stream = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${stream} 0 R >>`));
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objects[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

export function writeDocument(format: DocumentFormat, words: DocumentWords): Buffer {
  if (format === 'docx') return writeDocx(words);
  if (format === 'pptx') return writePptx(words);
  return writePdf(words);
}
