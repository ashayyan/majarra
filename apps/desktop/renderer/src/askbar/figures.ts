/**
 * P12-B6: whether the item the bar read has a figure to fact-check, so the bar offers the check.
 * Main reads the figures themselves (extractFigures in @majarra/shared) and refuses an item with
 * none; this mirrors its rule: a number, written with Western or Arabic-Indic digits, that is not
 * a bare year between 1900 and 2100.
 */
const NUMBER = /(?<![\w.])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?![\w])/g;
const UNIT_NEXT = /^\s*(%|٪|sar|ر\.?س|usd|\$|eur|€|gbp|£|aed|kwd|qar|bhd|omr|egp|jod)(?![\p{L}\p{N}])/iu;
const UNIT_BEFORE = /(%|٪|sar|ر\.?س|usd|\$|eur|€|gbp|£|aed|kwd|qar|bhd|omr|egp|jod)\s*$/iu;

function westernDigits(text: string): string {
  return text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .replace(/٬/g, ',');
}

export function hasFigures(text: string): boolean {
  for (const line of westernDigits(text).split(/\r?\n/)) {
    for (const m of line.matchAll(NUMBER)) {
      const whole = m[1] ?? '';
      const value = Number(whole.replace(/,/g, ''));
      const start = m.index ?? 0;
      const unit = UNIT_NEXT.test(line.slice(start + m[0].length)) || UNIT_BEFORE.test(line.slice(0, start));
      if (!unit && m[2] === undefined && !whole.includes(',') && value >= 1900 && value <= 2100) continue;
      return true;
    }
  }
  return false;
}
