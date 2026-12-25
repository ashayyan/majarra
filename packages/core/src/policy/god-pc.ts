import type { ButtonInfo } from '../browser/field-guard.js';
import { isNavKey } from '../pc/pc-control.js';
import type { ScreenSpot } from '../pc/screen-spot.js';
import type { ApprovalCall } from './approval-policy.js';
import { mayPayInApp, pressedInApp, saidPress, saysPay } from './god-browser.js';
import { GO, park, type StepContext, type StepJudgement } from './god-verdict.js';
import { pageMoney } from './page-total.js';
import { pricesIn } from './said-sum.js';
import { isRecord } from './step-commands.js';

/** A click, a key or text in an app of this PC (God mode): judged by what stands there, not by the call, which names a point. */

const NOT_SEEN = 'Majarra cannot tell what stands at this point of the app, so it cannot tell what a click does. Look at the app, and click it yourself or allow this.';
const NO_FOCUS = 'Majarra cannot tell what this key would press in the app. Look at the app, and press it yourself or allow this.';
const MAY_PAY = 'This window names a price or a button that pays, and Majarra cannot tell what this key would press. Look at the app, and press it yourself or allow this.';
/** Programs for writing and counting: a total in one of them is somebody's figures, and none that is paid there. */
const WRITES = /^(excel|winword|powerpnt|onenote|notepad|notepad\+\+|wordpad|soffice(\.bin)?|code|explorer|acrobat|acrord32|mspaint|calc|calculatorapp|obsidian)$/i;
/** The window's own frame and its scroll bars. */
const OF_THE_WINDOW = /^(minimi[sz]e|maximi[sz]e|restore( down)?|(page|line|scroll) (up|down|left|right)|vertical|horizontal|تصغير|تكبير|استعادة)$/i;
/** What is typed here is looked for, not sent with an order. */
const LOOKS_UP = /\b(search|find|filter|address and search bar|file name)\b|بحث/i;
const PRESSES = /^(?:(?:ctrl|shift|alt)\+)*(?:enter|return|space)$/i;
/** `Ctrl+S` and the like; Alt opens a control by a letter of its name, and a letter alone does in many dialogs. */
const SHORTCUT = /^(?:ctrl|shift)\+(?:(?:ctrl|shift)\+)*[^+]+$/i;
const HARMLESS_KEY = /^(?:(?:ctrl|shift|alt)\+)*(?:tab|esc(?:ape)?|up|down|left|right|home|end|page_?up|page_?down|pgup|pgdn|backspace|delete|del|insert|f4|f5)$/i;

/** The control as the page of a browser gives one, so the same rules read it. */
function asButton(spot: ScreenSpot, label: string, type: string): ButtonInfo {
  const money = WRITES.test(spot.exe) ? { totals: [], others: [] } : pageMoney(spot.text);
  return { label, type, action: '', method: '', card: false, totals: money?.totals ?? null, others: money?.others ?? [], ...(spot.cut && { unread: true }) };
}

/** Something in this window can be paid: it names a total or shows a button that pays. */
function canPay(spot: ScreenSpot): boolean {
  if (WRITES.test(spot.exe)) return false;
  const money = pageMoney(spot.text);
  return money === null || money.totals.some((entry) => pricesIn(entry).some(({ number }) => /[1-9]/.test(number))) || spot.buttons.some(saysPay);
}

const seen = async (call: ApprovalCall, at: 'point' | 'focus', ctx: StepContext): Promise<ScreenSpot | null> => (ctx.spot ? ctx.spot(call, at).catch(() => null) : null);

function onControl(call: ApprovalCall, spot: ScreenSpot, ctx: StepContext): StepJudgement | null {
  if (spot.at === null) return null;
  const { kind, label } = spot.at;
  if (kind === 'frame' || OF_THE_WINDOW.test(label)) return GO;
  if (label === '' && kind !== 'button') return GO;
  return pressedInApp(call, asButton(spot, label, kind === 'button' ? 'button' : 'choice'), ctx);
}

async function click(call: ApprovalCall, ctx: StepContext): Promise<StepJudgement> {
  const said = saidPress(call, ctx);
  if (said.verdict.do === 'park') return said;
  const spot = await seen(call, 'point', ctx);
  if (spot === null) return park('step', NOT_SEEN);
  // A field that is clicked only takes the focus.
  if (spot.at?.kind === 'field' || spot.at?.kind === 'editor') return GO;
  return onControl(call, spot, ctx) ?? park('step', NOT_SEEN);
}

/** Enter or Space, wherever the focus is. */
async function presses(call: ApprovalCall, space: boolean, ctx: StepContext): Promise<StepJudgement> {
  const spot = await seen(call, 'focus', ctx);
  if (spot === null) return park('step', NO_FOCUS);
  const kind = spot.at?.kind;
  if (kind === 'editor' || (space && kind === 'field')) return GO;
  // Enter in a field sends its form, and the button that it presses is not said anywhere.
  if (kind === 'field') return LOOKS_UP.test(spot.at?.label ?? '') || !canPay(spot) ? GO : mayPayInApp(asButton(spot, spot.at?.label ?? '', 'button'), ctx, MAY_PAY);
  if (kind === 'choice' && !space && canPay(spot)) return mayPayInApp(asButton(spot, spot.at?.label ?? '', 'button'), ctx, MAY_PAY);
  return onControl(call, spot, ctx) ?? (canPay(spot) ? mayPayInApp(asButton(spot, '', 'button'), ctx, MAY_PAY) : park('step', NO_FOCUS));
}

/** A key or text that may press something by a letter: only in a window where nothing can be paid, or into a field. */
async function mayPress(call: ApprovalCall, typed: boolean, ctx: StepContext): Promise<StepJudgement> {
  const spot = await seen(call, 'focus', ctx);
  if (spot === null) return typed ? GO : park('step', NO_FOCUS);
  if (typed && (spot.at?.kind === 'field' || spot.at?.kind === 'editor')) return GO;
  return canPay(spot) ? mayPayInApp(asButton(spot, spot.at?.label ?? '', 'button'), ctx, MAY_PAY) : GO;
}

export async function inApp(call: ApprovalCall, does: string, ctx: StepContext): Promise<StepJudgement> {
  const input = isRecord(call.input) ? call.input : {};
  if (does === 'click') return click(call, ctx);
  if (does === 'key') {
    const key = typeof input['key'] === 'string' ? input['key'].trim() : '';
    if (PRESSES.test(key)) return presses(call, /space$/i.test(key), ctx);
    if (isNavKey(key) || HARMLESS_KEY.test(key) || SHORTCUT.test(key)) return GO;
    return mayPress(call, /^.$/u.test(key), ctx);
  }
  if (does === 'type') {
    const text = typeof input['text'] === 'string' ? input['text'] : '';
    // The driver presses Enter for a new line, and Tab moves the focus to whatever is next.
    if (/\t[\s\S]*[\s]/.test(text)) return mayPress(call, false, ctx);
    if (/\n/.test(text)) return presses(call, false, ctx);
    return text.trim() === '' && text !== '' ? presses(call, true, ctx) : mayPress(call, true, ctx);
  }
  return GO;
}
