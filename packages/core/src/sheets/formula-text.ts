import { type FormulaToken, readFormula } from './refs.js';

/**
 * How a formula is written in the file against how a person writes it: functions newer than Excel
 * 2007 carry a mark in the file, and so do the names inside LET and LAMBDA. Without the mark Excel
 * shows #NAME?.
 */

const NEWER = new Set(
  (
    'ACOT ACOTH AGGREGATE ARABIC ARRAYTOTEXT BASE BETA.DIST BETA.INV BINOM.DIST BINOM.DIST.RANGE BINOM.INV BITAND BITLSHIFT BITOR BITRSHIFT BITXOR BYCOL BYROW ' +
    'CEILING.MATH CEILING.PRECISE CHISQ.DIST CHISQ.DIST.RT CHISQ.INV CHISQ.INV.RT CHISQ.TEST CHOOSECOLS CHOOSEROWS COMBINA CONCAT CONFIDENCE.NORM CONFIDENCE.T COT COTH ' +
    'COVARIANCE.P COVARIANCE.S CSC CSCH DAYS DECIMAL DROP ENCODEURL ERF.PRECISE ERFC.PRECISE EXPAND EXPON.DIST F.DIST F.DIST.RT F.INV F.INV.RT F.TEST FIELDVALUE FILTERXML ' +
    'FLOOR.MATH FLOOR.PRECISE FORECAST.ETS FORECAST.ETS.CONFINT FORECAST.ETS.SEASONALITY FORECAST.ETS.STAT FORECAST.LINEAR FORMULATEXT GAMMA GAMMA.DIST GAMMA.INV GAMMALN.PRECISE ' +
    'GAUSS GROUPBY HSTACK HYPGEOM.DIST IFNA IFS IMAGE IMCOSH IMCOT IMCSC IMCSCH IMSEC IMSECH IMSINH IMTAN ISFORMULA ISOMITTED ISOWEEKNUM LAMBDA LET LOGNORM.DIST LOGNORM.INV ' +
    'MAKEARRAY MAP MAXIFS MINIFS MODE.MULT MODE.SNGL MUNIT NEGBINOM.DIST NORM.DIST NORM.INV NORM.S.DIST NORM.S.INV NUMBERVALUE PDURATION PERCENTILE.EXC PERCENTILE.INC ' +
    'PERCENTOF PERCENTRANK.EXC PERCENTRANK.INC PERMUTATIONA PHI PIVOTBY POISSON.DIST QUARTILE.EXC QUARTILE.INC RANDARRAY RANK.AVG RANK.EQ REDUCE REGEXEXTRACT REGEXREPLACE ' +
    'REGEXTEST RRI SCAN SEC SECH SEQUENCE SHEET SHEETS SKEW.P SORTBY STDEV.P STDEV.S SWITCH T.DIST T.DIST.2T T.DIST.RT T.INV T.INV.2T T.TEST TAKE TEXTAFTER TEXTBEFORE ' +
    'TEXTJOIN TEXTSPLIT TOCOL TOROW TRIMRANGE UNICHAR UNICODE UNIQUE VALUETOTEXT VAR.P VAR.S VSTACK WEBSERVICE WEIBULL.DIST WRAPCOLS WRAPROWS XLOOKUP XMATCH XOR Z.TEST'
  ).split(' '),
);
const NEWER_SHEET = new Set(['FILTER', 'SORT']);
const MARK = /^_xlfn\.(?:_xlws\.)?|^_xlws\.|^_xlpm\./i;

/** A function's name as people know it, in capitals. */
export const functionName = (text: string): string => text.replace(MARK, '').toUpperCase();

/** The formula as a person reads and types it. */
export function shownFormula(formula: string): string {
  if (!formula.includes('_xl')) return formula;
  return readFormula(formula)
    .map((t) => (t.t === 'function' || t.t === 'name' ? t.text.replace(MARK, '') : t.text))
    .join('');
}

/** The names a LET or LAMBDA whose opening bracket stands at `open` gives to its own values. */
function ownNames(tokens: readonly FormulaToken[], open: number, every: 1 | 2): string[] {
  const names: string[] = [];
  let depth = 0;
  let argument = 0;
  for (let i = open; i < tokens.length; i++) {
    const token = tokens[i];
    if (token?.t === 'name' && depth === 1 && argument % every === 0 && /^\s*,/.test(tokens[i + 1]?.text ?? '')) names.push(token.text.replace(MARK, '').toLowerCase());
    if (token?.t !== 'text') continue;
    for (const ch of token.text) {
      if (ch === '(' || ch === '{') depth++;
      else if (ch === ')' || ch === '}') depth--;
      else if (ch === ',' && depth === 1) argument++;
      if (depth === 0 && ch === ')') return names;
    }
  }
  return names;
}

/** The formula as the file holds it: capitals for functions and cells, and the marks Excel looks for. */
export function fileFormula(formula: string): string {
  const tokens = readFormula(formula.trim().replace(/^=/, ''));
  const own = new Set<string>();
  for (const [i, t] of tokens.entries()) {
    if (t.t !== 'function') continue;
    const name = functionName(t.text);
    if (name === 'LET' || name === 'LAMBDA') for (const n of ownNames(tokens, i + 1, name === 'LET' ? 2 : 1)) own.add(n);
  }
  return tokens
    .map((t) => {
      if (t.t === 'function') {
        const name = functionName(t.text);
        if (own.has(name.toLowerCase())) return `_xlpm.${t.text.replace(MARK, '')}`;
        return NEWER_SHEET.has(name) ? `_xlfn._xlws.${name}` : NEWER.has(name) ? `_xlfn.${name}` : name;
      }
      if (t.t === 'name') {
        const name = t.text.replace(MARK, '');
        return own.has(name.toLowerCase()) ? `_xlpm.${name}` : /^(?:true|false)$/i.test(name) ? name.toUpperCase() : t.text;
      }
      if (t.t === 'ref') return t.prefix + t.text.slice(t.prefix.length).toUpperCase();
      // `Sales[@Price]` is short for `Sales[[#This Row],[Price]]`, which is what the file says.
      if (t.t === 'table') return t.text.replace(/\[@\]$/, '[#This Row]').replace(/\[@(\[.*\]|[^\]]*)\]$/s, (_, column: string) => `[[#This Row],${column.startsWith('[') ? column : `[${column}]`}]`);
      return t.text;
    })
    .join('');
}

/** Functions that take whole ranges by themselves, so a range inside them needs no array formula. */
const TAKES_RANGES = new Set(
  (
    'SUM AVERAGE AVERAGEA COUNT COUNTA COUNTBLANK MAX MAXA MIN MINA PRODUCT SUMSQ SUBTOTAL AGGREGATE SUMIF SUMIFS COUNTIF COUNTIFS AVERAGEIF AVERAGEIFS MAXIFS MINIFS SUMPRODUCT ' +
    'SUMX2MY2 SUMX2PY2 SUMXMY2 VLOOKUP HLOOKUP LOOKUP XLOOKUP XMATCH MATCH INDEX OFFSET ROWS COLUMNS ROW COLUMN AREAS MEDIAN MODE MODE.SNGL LARGE SMALL RANK RANK.EQ RANK.AVG ' +
    'PERCENTILE PERCENTILE.INC PERCENTILE.EXC PERCENTRANK PERCENTRANK.INC PERCENTRANK.EXC QUARTILE QUARTILE.INC QUARTILE.EXC STDEV STDEVA STDEVP STDEVPA STDEV.S STDEV.P VAR VARA ' +
    'VARP VARPA VAR.S VAR.P AVEDEV DEVSQ GEOMEAN HARMEAN TRIMMEAN KURT SKEW SKEW.P CORREL COVAR COVARIANCE.P COVARIANCE.S PEARSON RSQ SLOPE INTERCEPT STEYX FORECAST FORECAST.LINEAR ' +
    'IRR MIRR NPV XIRR XNPV AND OR XOR CONCAT TEXTJOIN GCD LCM MULTINOMIAL SERIESSUM NETWORKDAYS NETWORKDAYS.INTL WORKDAY WORKDAY.INTL DSUM DCOUNT DCOUNTA DGET DMAX DMIN DAVERAGE ' +
    'DPRODUCT DSTDEV DSTDEVP DVAR DVARP CHITEST CHISQ.TEST FTEST F.TEST TTEST T.TEST ZTEST Z.TEST FREQUENCY MDETERM MMULT MINVERSE TRANSPOSE FORMULATEXT ISREF CELL GETPIVOTDATA'
  ).split(' '),
);

/** Functions that give back more than one value. */
const GIVES_RANGES = new Set(
  (
    'SEQUENCE RANDARRAY UNIQUE SORT SORTBY FILTER TRANSPOSE MMULT MINVERSE MUNIT VSTACK HSTACK TOCOL TOROW WRAPCOLS WRAPROWS TAKE DROP EXPAND CHOOSECOLS CHOOSEROWS TEXTSPLIT ' +
    'MAKEARRAY BYROW BYCOL MAP SCAN FREQUENCY GROWTH LINEST LOGEST TREND MODE.MULT GROUPBY PIVOTBY TRIMRANGE'
  ).split(' '),
);

/**
 * Whether a formula works on a range as a whole, `SUM(A1:A3*B1:B3)`. The file then has to say that
 * it is an array formula, or Excel takes one cell of each range.
 */
export function needsArray(tokens: readonly FormulaToken[]): boolean {
  const calls: (string | null)[] = [];
  for (const [i, t] of tokens.entries()) {
    if (t.t === 'function' && GIVES_RANGES.has(functionName(t.text))) return true;
    if (t.t === 'text') {
      const before = tokens[i - 1];
      for (const [k, ch] of [...t.text].entries()) {
        if (ch === '(') calls.push(k === 0 && before?.t === 'function' ? functionName(before.text) : null);
        else if (ch === ')') calls.pop();
        else if (ch === '{') return calls.every((name) => name === null || !TAKES_RANGES.has(name));
      }
      continue;
    }
    const wide = (t.t === 'ref' && !t.single) || (t.t === 'table' && !/#This Row/i.test(t.text));
    if (!wide) continue;
    const call = calls.findLast((name) => name !== null);
    if (call === undefined || !TAKES_RANGES.has(call)) return true;
    const text = (token: FormulaToken | undefined): string => (token?.t === 'text' ? token.text.trim() : '');
    if (/[-+*/^&=<>]$/.test(text(tokens[i - 1])) || /^[-+*/^&=<>%]/.test(text(tokens[i + 1]))) return true;
  }
  return false;
}
