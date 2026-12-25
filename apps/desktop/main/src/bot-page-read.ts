import { PAGE_TEXT_MAX } from '@majarra/core';

/**
 * The script that tells what a click at a target of a bot's page would press, and what a person can
 * see on that page about money. It runs in the driver's own world and only reads. Its answer is the
 * page's word: main judges it (core policy/god-browser.ts), and nothing here decides anything.
 */

/** A page with more parts than this is not looked at, and its pay buttons wait. */
const NODES_MAX = 30_000;
/** A total stands within so many pixels of its button. One that is further away opens nothing. */
const NEAR_PX = 4_000;

/** Frames that hold no more than card fields, a human check or a wallet button, by who serves them. */
const KNOWN_FRAMES =
  '(^|\\.)(stripe\\.com|stripe\\.network|link\\.com|checkout\\.com|adyen\\.com|adyenpayments\\.com|braintreegateway\\.com|braintree-api\\.com|paypal\\.com|paypalobjects\\.com|pay\\.google\\.com|apple\\.com|oppwa\\.com|moyasar\\.com|tap\\.company|payfort\\.com|paytabs\\.(com|sa)|squareup\\.com|squarecdn\\.com|shopifycs\\.com|pci\\.shopifyinc\\.com|recaptcha\\.net|google\\.com|gstatic\\.com|googletagmanager\\.com|doubleclick\\.net|hcaptcha\\.com|challenges\\.cloudflare\\.com|cardinalcommerce\\.com)$';

/**
 * `find`: an expression for the element at the target, or null. The answer has the words of the
 * button, the form it sends or where it leads, `text` with what a person sees near it line by line,
 * `rest` with what may be seen elsewhere, and `unread` when a part of the page cannot be read.
 */
export const BUTTON_SCRIPT = (find: string): string =>
  `(() => {
    const el = ${find};
    if (!el) return null;
    const get = (e, name) => Element.prototype.getAttribute.call(e, name) || '';
    const all = (e, css) => Array.from(Element.prototype.querySelectorAll.call(e, css));
    const closest = (e, css) => Element.prototype.closest.call(e, css);
    const ticks = (e) => e instanceof HTMLInputElement && (e.type === 'radio' || e.type === 'checkbox');
    const it = closest(el, 'button, a[href], input, summary, label, [role="button"], [role="link"], [role="menuitem"]') || el;
    const at = it.getBoundingClientRect();
    const middle = at.top + at.height / 2;
    const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'TITLE', 'META', 'LINK', 'DEL', 'S', 'STRIKE', 'TEXTAREA', 'DATALIST', 'AUDIO', 'DESC', 'DEFS']);
    const QUANTITY = /qty|quantity|how many|الكمية|عدد/i;
    let left = ${String(NODES_MAX)};
    let unread = false;

    const channels = (color) => { const m = /^rgba?\\(([\\d.]+), ([\\d.]+), ([\\d.]+)(?:, ([\\d.]+))?\\)$/.exec(color); return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])] : null; };
    const light = ([r, g, b]) => [r, g, b].map((c) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
    const faint = (color, ground) => {
      const [a, b] = [channels(color), channels(ground)];
      if (!a || !b) return color === ground;
      if (a[3] < 0.2) return true;
      const [x, y] = [light(a), light(b)];
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) < 1.3;
    };
    const meet = (a, b) => (a ? { left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) } : { left: b.left, top: b.top, right: b.right, bottom: b.bottom });

    // One stream of text, with the breaks a person sees. Numbers of two boxes in a row are kept apart by a tab.
    const stream = () => ({ out: '', gap: '', last: null });
    const RANK = { '': 0, ' ': 1, '\\t': 2, '\\n': 3 };
    const wide = (s, gap) => { if (RANK[gap] > RANK[s.gap]) s.gap = gap; };
    const put = (s, words, first, end) => {
      const text = words.trim();
      if (/^\\s/.test(words)) wide(s, ' ');
      if (text === '') return;
      let gap = s.out === '' ? '' : s.gap;
      if (s.last && first && /[\\p{Nd}.,\\u066b\\u066c]$/u.test(s.out) && /^[\\p{Nd}.,\\u066b\\u066c]/u.test(text)) {
        const row = Math.abs(s.last.top + s.last.height / 2 - first.top - first.height / 2) < Math.min(s.last.height, first.height) / 2;
        const joined = row && first.left - s.last.right > -2 && first.left - s.last.right < first.height / 3;
        if (row ? gap === '\\n' || !joined : gap === '' || gap === ' ') gap = '\\t';
      }
      s.out += gap + text;
      s.gap = /\\s$/.test(words) ? ' ' : '';
      s.last = end || null;
    };

    // What a person sees: near the button for sure, or perhaps, or not at all.
    const reader = (one) => {
      const near = stream();
      const rest = one ? near : stream();
      const both = (gap) => { wide(near, gap); wide(rest, gap); };
      const say = (words, rects, state, owner) => {
        const shown = rects.filter((r) => r.width > 0.5 && r.height > 0.5);
        if (shown.length === 0 || state.clear < 0.1 || state.hidden) return;
        const box = shown.reduce((a, r) => ({ left: Math.min(a.left, r.left), top: Math.min(a.top, r.top), right: Math.max(a.right, r.right), bottom: Math.max(a.bottom, r.bottom) }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
        if (box.right + scrollX <= 1 || box.bottom + scrollY <= 1) return;
        const cut = state.clip ? meet(state.clip, box) : box;
        const part = (Math.max(0, cut.right - cut.left) * Math.max(0, cut.bottom - cut.top)) / ((box.right - box.left) * (box.bottom - box.top));
        if (part < 0.1) return;
        const x = shown[0].left + shown[0].width / 2;
        const y = shown[0].top + shown[0].height / 2;
        const over = !one && x >= 0 && y >= 0 && x < innerWidth && y < innerHeight ? (owner.getRootNode().elementFromPoint ? owner.getRootNode().elementFromPoint(x, y) : document.elementFromPoint(x, y)) : null;
        const covered = over !== null && over !== owner && !over.contains(owner) && !owner.contains(over);
        const sure = one || (part > 0.6 && !covered && !state.doubt && state.clear >= 0.3 && !faint(state.color, state.ground) && Math.abs(y - middle) <= ${String(NEAR_PX)});
        const other = sure ? rest : near;
        if (other !== (sure ? near : rest)) wide(other, '\\n');
        put(sure ? near : rest, words, shown[0], shown[shown.length - 1]);
      };
      const text = (node, state) => {
        const words = state.pre ? node.data : node.data.replace(/[\\t\\n\\r ]+/g, ' ');
        if (words.trim() === '') { if (words !== '') both(' '); return; }
        const range = document.createRange();
        range.selectNodeContents(node);
        say(words, Array.from(range.getClientRects()), state, node.parentElement || node.getRootNode().host || document.body);
      };
      const frame = (e) => {
        try {
          const inner = e.contentDocument;
          if (inner) { both('\\n'); put(rest, inner.body ? inner.body.innerText : ''); both('\\n'); return; }
        } catch {}
        let host = '';
        try { host = new URL(get(e, 'src') || get(e, 'data'), document.baseURI).hostname; } catch {}
        if (!new RegExp(${JSON.stringify(KNOWN_FRAMES)}, 'i').test(host)) unread = true;
      };
      const drawn = (e, side, state) => {
        const css = getComputedStyle(e, side);
        if (!css || css.content === 'none' || css.content === 'normal' || css.display === 'none') return;
        const words = Array.from(css.content.matchAll(/"((?:[^"\\\\\\\\]|\\\\\\\\.)*)"|attr\\(([\\w-]+)\\)/g), (m) => (m[2] ? get(e, m[2]) : m[1])).join('').replace(/\\p{Co}/gu, '');
        if (!/[\\p{L}\\p{N}\\p{Sc}+]/u.test(words)) return;
        if (!/^inline/.test(css.display)) both('\\n');
        say(words, Array.from(e.getClientRects()), { ...state, color: css.color, clear: state.clear * Number(css.opacity), hidden: css.visibility !== 'visible' || parseFloat(css.fontSize) < 4 }, e);
        for (const s of [near, rest]) s.last = null;
        if (!/^inline/.test(css.display)) both('\\n');
      };
      const walk = (e, above) => {
        if ((left -= 1) < 0) return;
        if (SKIP.has(e.tagName.toUpperCase())) return;
        const css = getComputedStyle(e);
        if (css.display === 'none') return;
        if (e.tagName === 'BR') { both('\\n'); return; }
        // An offer that is not chosen says nothing about what is paid.
        if (e !== it && ((e instanceof HTMLLabelElement && ticks(e.control) && !e.control.checked) || (/^(radio|checkbox|option|tab)$/.test(get(e, 'role')) && (get(e, 'aria-checked') === 'false' || get(e, 'aria-selected') === 'false')))) return;
        if (css.textDecorationLine.includes('line-through')) return;
        const box = e.getBoundingClientRect();
        const ground = channels(css.backgroundColor);
        const fixed = css.position === 'fixed';
        const loose = css.position === 'absolute' || fixed;
        const state = {
          clear: above.clear * Number(css.opacity),
          hidden: css.visibility !== 'visible' || parseFloat(css.fontSize) < 4,
          color: css.webkitTextFillColor || css.color,
          ground: ground && ground[3] < 0.5 ? above.ground : css.backgroundColor,
          pre: /^(pre|break-spaces)/.test(css.whiteSpace),
          doubt: above.doubt || (css.clipPath !== 'none' && css.clipPath !== ''),
          clip: fixed ? null : loose ? above.far : above.clip,
          far: fixed ? null : above.far,
        };
        const cuts = css.overflowX === 'hidden' || css.overflowX === 'clip' || css.overflowY === 'hidden' || css.overflowY === 'clip' || (loose && css.clip !== 'auto');
        if (cuts && e !== document.body && e !== document.documentElement) {
          const inner = loose && css.clip !== 'auto' ? (([t, r, b, l]) => ({ left: box.left + (l || 0), top: box.top + (t || 0), right: Number.isFinite(r) ? box.left + r : box.right, bottom: Number.isFinite(b) ? box.top + b : box.bottom }))((css.clip.match(/-?[\\d.]+px|auto/g) || []).map(parseFloat)) : box;
          state.clip = meet(state.clip, inner);
        }
        if (css.position !== 'static' || css.transform !== 'none') state.far = state.clip;
        const block = !/^(inline|contents|ruby)/.test(css.display);
        const cell = css.display === 'table-cell';
        const edge = cell ? '\\t' : block || e.tagName === 'BUTTON' || e.tagName === 'LABEL' || get(e, 'role') === 'button' ? '\\n' : /^inline-/.test(css.display) ? ' ' : '';
        both(edge);
        const seen = box.width >= 8 && box.height >= 8 && state.clear >= 0.1 && !state.hidden && box.right + scrollX > 1 && box.bottom + scrollY > 1;
        if (e instanceof HTMLInputElement || e instanceof HTMLSelectElement) {
          const kind = e instanceof HTMLInputElement ? e.type : 'select';
          const value = kind === 'select' ? Array.from(e.selectedOptions, (o) => o.text).join(' ') : e.value;
          if (value.trim() !== '' && !/^(hidden|password|radio|checkbox|file|image|email|tel|date|time|month|week|color|range)$/.test(kind) && !/(^|\\s)(cc-|one-time-code|tel|postal-code|street|address|name|email)/.test(get(e, 'autocomplete'))) {
            const about = [get(e, 'name'), e.id, get(e, 'aria-label'), ...Array.from(e.labels || [], (l) => l.innerText)].join(' ');
            both(' ');
            say((QUANTITY.test(about) ? 'Quantity: ' : '') + value, [box], state, e);
            both(' ');
          }
        } else if (e.tagName === 'IMG') {
          if (seen && get(e, 'alt').trim() !== '') { both('\\n'); say(get(e, 'alt'), [box], { ...state, color: 'x', ground: 'y' }, e); both('\\n'); }
        } else if (/^(IFRAME|FRAME|OBJECT|EMBED|CANVAS)$/.test(e.tagName)) {
          if (seen && box.width >= 20 && box.height >= 12) {
            if (e.tagName === 'CANVAS') unread = true;
            else frame(e);
          }
        } else {
          drawn(e, '::before', state);
          const kids = e.shadowRoot ? e.shadowRoot.childNodes : e.tagName === 'SLOT' && e.assignedNodes().length > 0 ? e.assignedNodes() : e.childNodes;
          // Its own element with nothing in it, and still something to see: a part that hides what it holds.
          if (kids.length === 0 && e.tagName.includes('-') && seen && box.width >= 40 && box.height >= 12) unread = true;
          for (const kid of Array.from(kids)) {
            if (kid.nodeType === Node.TEXT_NODE) text(kid, state);
            else if (kid.nodeType === Node.ELEMENT_NODE) walk(kid, state);
          }
          drawn(e, '::after', state);
        }
        both(edge);
      };
      return { near, rest, walk };
    };
    const page = { clear: 1, clip: null, far: null, doubt: false, ground: 'rgb(255, 255, 255)' };

    const words = reader(true);
    words.walk(it, page);
    const named = [it, ...all(it, '[aria-label], [title], img[alt], svg title')].flatMap((e) => [get(e, 'aria-label'), get(e, 'title'), get(e, 'alt'), e.tagName.toLowerCase() === 'title' ? e.textContent : '']);
    const by = get(it, 'aria-labelledby').split(/\\s+/).map((id) => (id && document.getElementById(id) ? document.getElementById(id).innerText : ''));
    const said = [words.near.out, it instanceof HTMLInputElement && !ticks(it) ? it.value : '', ...named, ...by].map((s) => (typeof s === 'string' ? s.trim() : '')).filter((s) => s !== '');
    unread = false;
    const seen = reader(false);
    if (document.body) seen.walk(document.body, page);

    const form = it instanceof HTMLButtonElement || it instanceof HTMLInputElement ? it.form : null;
    const sends = form !== null && (it.type === 'submit' || it.type === 'image');
    const address = sends ? get(it, 'formaction') || get(form, 'action') : '';
    let action = '';
    try { action = sends ? new URL(address, document.baseURI).href : ''; } catch { action = address; }
    const plain = it instanceof HTMLAnchorElement && !closest(it, 'form') && !it.hasAttribute('onclick') && !it.hasAttribute('data-method') && get(it, 'role') !== 'button';
    const choice = ticks(it) || (it instanceof HTMLLabelElement && ticks(it.control));
    const whole = document.body !== null && left >= 0 && seen.near.out.length + seen.rest.out.length <= ${String(PAGE_TEXT_MAX)};
    return {
      label: Array.from(new Set(said)).join('\\n'),
      type: sends ? it.type : it instanceof HTMLAnchorElement ? 'link' : choice ? 'choice' : 'button',
      action,
      method: sends ? (get(it, 'formmethod') || get(form, 'method') || 'get').toLowerCase() : '',
      card: form !== null && all(form, 'input[autocomplete*="cc-"], iframe[src*="stripe"], iframe[src*="checkout"], iframe[name*="card"]').length > 0,
      href: plain ? it.href : '',
      text: whole ? seen.near.out : null,
      rest: whole ? seen.rest.out : '',
      unread,
    };
  })()`;
