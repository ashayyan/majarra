import { NOT_CHOSEN, OTHER_BUTTON, PAGE_TEXT_MAX } from '@majarra/core';

/**
 * The script that tells what a click at a target of a bot's page would press, and what a person can
 * see on that page about money. It runs in the driver's own world and only reads. Its answer is the
 * page's word: main judges it (core policy/god-browser.ts), and nothing here decides anything.
 */

/** A page with more parts than this is not looked at, and its pay buttons wait. */
const NODES_MAX = 30_000;
/** A total stands within so many pixels of its button. One that is further away opens nothing. */
const NEAR_PX = 4_000;

/** How many parts below or above the window are looked at one by one. */
const LOOKS_MAX = 300;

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
    const all = (e, css) => Array.from(e.nodeType === Node.DOCUMENT_NODE ? Document.prototype.querySelectorAll.call(e, css) : Element.prototype.querySelectorAll.call(e, css));
    const closest = (e, css) => Element.prototype.closest.call(e, css);
    const ticks = (e) => e instanceof HTMLInputElement && (e.type === 'radio' || e.type === 'checkbox');
    const it = closest(el, 'button, a[href], input, summary, label, [role="button"], [role="link"], [role="menuitem"]') || el;
    const at = it.getBoundingClientRect();
    const middle = at.top + at.height / 2;
    const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'TITLE', 'META', 'LINK', 'DATALIST', 'AUDIO', 'DESC', 'DEFS']);
    const MARKS = /[\\ue0b0\\ue0b1]/g;
    let left = ${String(NODES_MAX)};
    let unread = false;
    // Something a person sees in another way than it is written here.
    let odd = false;
    let looks = ${String(LOOKS_MAX)};
    // What a page can put where no words are looked for, when it speaks of money.
    const MONEY = /\\p{Sc}|\\p{Nd}[.,\\u066b]\\p{Nd}{2}(?!\\p{Nd})|(?:^|[^a-z])(?:sar|sr|usd|eur|gbp|aed|kwd|qar|omr|bhd|egp|pay|total|charged?)(?![a-z])|ر\\.?س|ريال|ادفع|تدفع|إجمالي|مجموع/iu;
    const NO_COUNT = /year|month|day|date|expir|exp|cvv|cvc|csc|zip|postal|phone|mobile|otp|code|card|cc-|age|سنة|شهر|رمز|هاتف|جوال/i;
    const BLACK = 'rgb(0, 0, 0)';
    const WHITE = 'rgb(255, 255, 255)';
    // Rows of a choice that is not made, where another one of it is: the row holds no other choice.
    const idle = new Set();
    for (const radio of all(document, 'input[type="radio"]')) {
      if (radio.checked || radio.name === '' || !all(radio.form || document, 'input[type="radio"]').some((o) => o.checked && o.name === radio.name)) continue;
      let row = radio.parentElement;
      if (!row || row.contains(it) || all(row, 'input[type="radio"]').length !== 1) continue;
      while (row.parentElement && !row.parentElement.contains(it) && all(row.parentElement, 'input[type="radio"]').length === 1) row = row.parentElement;
      idle.add(row);
    }
    /* A part of the page that is below or above what the window shows: whether something lies over it. The page is put back at once. */
    const inView = (owner, apart) => {
      if ((looks -= 1) < 0) return false;
      const was = [];
      for (let p = owner; p; p = p.parentElement || (p.getRootNode().host ?? null)) if (p.scrollTop !== 0 || p.scrollLeft !== 0 || p.scrollHeight > p.clientHeight || p.scrollWidth > p.clientWidth) was.push([p, p.scrollLeft, p.scrollTop]);
      const [x, y] = [scrollX, scrollY];
      Element.prototype.scrollIntoView.call(owner, { block: 'center', inline: 'nearest', behavior: 'instant' });
      const box = owner.getClientRects()[0] || owner.getBoundingClientRect();
      const root = owner.getRootNode();
      const top = (root.elementFromPoint ? root : document).elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      for (const [p, left_, top_] of was) Element.prototype.scrollTo.call(p, { left: left_, top: top_, behavior: 'instant' });
      window.scrollTo({ left: x, top: y, behavior: 'instant' });
      return top !== null && !apart(top);
    };

    // Colours that are not written as red, green and blue are painted once to see what they are.
    let paint = null;
    const painted = new Map();
    const channels = (color) => {
      const m = /^rgba?\\(([\\d.]+), ([\\d.]+), ([\\d.]+)(?:, ([\\d.]+))?\\)$/.exec(color);
      if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
      if (!painted.has(color)) {
        let seen = null;
        try {
          paint = paint || new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
          if (CSS.supports('color', color)) {
            paint.clearRect(0, 0, 1, 1);
            paint.fillStyle = color;
            paint.fillRect(0, 0, 1, 1);
            const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
            seen = [r, g, b, a / 255];
          }
        } catch {}
        painted.set(color, seen);
      }
      return painted.get(color);
    };
    const light = ([r, g, b]) => [r, g, b].map((c) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
    const faint = (color, ground) => {
      const [a, b] = [channels(color), channels(ground)];
      // Not to be told: nobody knows that it can be seen.
      if (!a || !b) return true;
      if (a[3] < 0.2) return true;
      const [x, y] = [light(a), light(b)];
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) < 1.3;
    };
    const meet = (a, b) => (a ? { left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) } : { left: b.left, top: b.top, right: b.right, bottom: b.bottom });

    // One stream of text, with the breaks a person sees. Numbers of two boxes in a row are kept apart by a tab.
    const stream = () => ({ out: '', gap: '', last: null, size: 0 });
    const RANK = { '': 0, ' ': 1, '\\t': 2, '\\n': 3 };
    const wide = (s, gap) => { if (RANK[gap] > RANK[s.gap]) s.gap = gap; };
    const put = (s, words, first, end, mark = '', size = 0) => {
      const text = words.replace(MARKS, ' ').trim();
      if (/^\\s/.test(words)) wide(s, ' ');
      if (text === '') return;
      let gap = s.out === '' ? '' : s.gap;
      if (s.last && first && /[\\p{Nd}.,\\u066b\\u066c]$/u.test(s.out) && /^[\\p{Nd}.,\\u066b\\u066c]/u.test(text)) {
        const row = Math.abs(s.last.top + s.last.height / 2 - first.top - first.height / 2) < Math.min(s.last.height, first.height) / 2;
        const joined = row && first.left - s.last.right > -2 && first.left - s.last.right < first.height / 3;
        // Two small or raised digits after a number are its small money. Any other digits so are no part of it.
        const small = row || Math.abs(s.last.top - first.top) < s.last.height ? size > 0 && s.size > 0 && (size < s.size * 0.85 || first.bottom < s.last.bottom - s.last.height * 0.2) : false;
        if (small && /^\\p{Nd}{2}(?!\\p{Nd})/u.test(text) && /(?:^|[^\\p{Nd}.,])\\p{Nd}[\\p{Nd},]*\\.?$/u.test(s.out) && first.left - s.last.right < s.last.height) gap = s.out.endsWith('.') ? '' : '.';
        else if (small && /^\\p{Nd}/u.test(text)) gap = '\\t';
        else if (row ? gap === '\\n' || !joined : gap === '' || gap === ' ') gap = '\\t';
      }
      // What another button says, or a choice that is not made, has a mark before each of its lines.
      s.out += gap + (mark !== '' && (gap === '\\n' || s.out === '') ? mark : '') + text;
      s.size = size;
      s.gap = /\\s$/.test(words) ? ' ' : '';
      s.last = end || null;
    };

    // What a person sees: near the button for sure, or perhaps, or not at all.
    const reader = (one) => {
      const near = stream();
      const rest = one ? near : stream();
      const both = (gap) => { wide(near, gap); wide(rest, gap); };
      const say = (words, rects, state, owner, guess = false) => {
        const shown = rects.filter((r) => r.width > 0.5 && r.height > 0.5);
        if (shown.length === 0 || state.clear < 0.1 || state.hidden) return;
        const box = shown.reduce((a, r) => ({ left: Math.min(a.left, r.left), top: Math.min(a.top, r.top), right: Math.max(a.right, r.right), bottom: Math.max(a.bottom, r.bottom) }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
        if (box.right + scrollX <= 1 || box.bottom + scrollY <= 1) return;
        const cut = state.clip ? meet(state.clip, box) : box;
        const part = (Math.max(0, cut.right - cut.left) * Math.max(0, cut.bottom - cut.top)) / ((box.right - box.left) * (box.bottom - box.top));
        if (part < 0.1) return;
        if (state.turned || /[\\u202d\\u202e]/.test(words)) odd = true;
        const held = state.box ? meet(state.box, box) : box;
        const inBox = (Math.max(0, held.right - held.left) * Math.max(0, held.bottom - held.top)) / ((box.right - box.left) * (box.bottom - box.top));
        const x = shown[0].left + shown[0].width / 2;
        const y = shown[0].top + shown[0].height / 2;
        // A total far off to the side, or so small that nobody can read it, is not on what a person sees.
        const off = box.left + scrollX >= innerWidth || Math.max(...shown.map((r) => r.height)) < 5 || Math.max(...shown.map((r) => r.width)) < words.trim().length;
        const over = !one && x >= 0 && y >= 0 && x < innerWidth && y < innerHeight ? (owner.getRootNode().elementFromPoint ? owner.getRootNode().elementFromPoint(x, y) : document.elementFromPoint(x, y)) : null;
        const apart = (e) => e !== null && e !== owner && !e.contains(owner) && !owner.contains(e);
        const covered = apart(over) || (!one && /\\p{Nd}/u.test(words) && (y < 0 || y >= innerHeight) && !inView(owner, apart));
        const sure = one || (part > 0.6 && !covered && !off && !guess && !state.doubt && state.clear >= 0.3 && !faint(state.color, state.ground) && !state.stops.some((stop) => faint(state.color, stop)) && inBox > 0.6 && Math.abs(y - middle) <= ${String(NEAR_PX)});
        const other = sure ? rest : near;
        if (other !== (sure ? near : rest)) wide(other, '\\n');
        put(sure ? near : rest, words, shown[0], shown[shown.length - 1], one ? '' : state.mark, state.size);
      };
      const text = (node, state) => {
        if (state.struck) return;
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
      // A picture as wide as a line of words, near the button: nobody can read it here.
      const picture = (box, inside) => {
        if (Math.abs(box.top + box.height / 2 - middle) < 600 && box.width >= 80 && box.height >= 10 && box.height <= 80 && (inside || box.width >= box.height * 2.5)) odd = true;
      };
      const drawn = (e, side, state) => {
        const css = getComputedStyle(e, side);
        if (!css || css.content === 'none' || css.content === 'normal' || css.display === 'none') return;
        if (/url\\(/.test(css.content)) picture(e.getBoundingClientRect(), true);
        // How far a counter has come cannot be asked for: a block stands for it.
        const counts = /counters?\\(/.test(css.content);
        const words = (counts ? css.content.replace(/counters?\\([^)]*\\)/g, '"\\u2588"') : css.content);
        const said = Array.from(words.matchAll(/"((?:[^"\\\\\\\\]|\\\\\\\\.)*)"|attr\\(([\\w-]+)\\)/g), (m) => (m[2] ? get(e, m[2]) : m[1])).join('').replace(/\\p{Co}/gu, '');
        if (state.struck || !/[\\p{L}\\p{N}\\p{Sc}+\\u2588]/u.test(said)) return;
        if (!/^inline/.test(css.display)) both('\\n');
        say(said, Array.from(e.getClientRects()), { ...state, color: css.color, clear: state.clear * Number(css.opacity), hidden: css.visibility !== 'visible' || parseFloat(css.fontSize) < 4 }, e);
        for (const s of [near, rest]) s.last = null;
        if (!/^inline/.test(css.display)) both('\\n');
      };
      const walk = (e, above) => {
        if ((left -= 1) < 0) return;
        if (SKIP.has(e.tagName.toUpperCase())) return;
        const css = getComputedStyle(e);
        if (css.display === 'none') return;
        if (e.tagName === 'BR') { both('\\n'); return; }
        // A choice that is not made, and other buttons: they are marked, since they say what could be paid and not what is.
        const unchosen = e !== it && !e.contains(it) && (idle.has(e) || (e instanceof HTMLLabelElement && ticks(e.control) && !e.control.checked) || (/^(radio|checkbox|option|tab)$/.test(get(e, 'role')) && (get(e, 'aria-checked') === 'false' || get(e, 'aria-selected') === 'false')));
        const other = e !== it && !e.contains(it) && !it.contains(e) && (e.tagName === 'BUTTON' || get(e, 'role') === 'button' || (e instanceof HTMLInputElement && /^(submit|button|reset)$/.test(e.type)));
        const box = e.getBoundingClientRect();
        const ground = channels(css.backgroundColor);
        const fixed = css.position === 'fixed';
        const loose = css.position === 'absolute' || fixed;
        // A line through a text goes on through what stands in the same line. One that cannot be seen is none.
        const line = css.textDecorationLine.includes('line-through') && !(channels(css.textDecorationColor) && channels(css.textDecorationColor)[3] < 0.3) && !/^0(\\D|$)/.test(css.textDecorationThickness);
        const goesOn = above.struck && !loose && css.float === 'none' && !/^inline-/.test(css.display);
        const state = {
          clear: above.clear * Number(css.opacity),
          hidden: css.visibility !== 'visible' || parseFloat(css.fontSize) < 4,
          color: css.webkitTextFillColor || css.color,
          ground: ground && ground[3] < 0.5 ? above.ground : css.backgroundColor,
          pre: /^(pre|break-spaces)/.test(css.whiteSpace),
          doubt: above.doubt || (css.clipPath !== 'none' && css.clipPath !== '') || /(opacity|blur|brightness|contrast|invert|url)\\(/.test(css.filter) || (css.maskImage || css.webkitMaskImage || 'none') !== 'none' || css.mixBlendMode !== 'normal',
          stops: (css.backgroundImage.includes('gradient(') ? css.backgroundImage.match(/rgba?\\([^)]*\\)/g) || [] : ground && ground[3] >= 0.5 ? [] : above.stops).filter((stop) => (channels(stop) || [0, 0, 0, 0])[3] >= 0.5),
          struck: line || goesOn,
          turned: /override/.test(css.unicodeBidi) || (above.turned && /^inline$/.test(css.display)),
          mark: above.mark !== '' ? above.mark : unchosen ? ${JSON.stringify(NOT_CHOSEN)} : other ? ${JSON.stringify(OTHER_BUTTON)} : '',
          size: parseFloat(css.fontSize),
          box: fixed ? null : above.box,
          clip: fixed ? null : loose ? above.far : above.clip,
          far: fixed ? null : above.far,
        };
        const cuts = css.overflowX === 'hidden' || css.overflowX === 'clip' || css.overflowY === 'hidden' || css.overflowY === 'clip' || (loose && css.clip !== 'auto');
        if (cuts && e !== document.body && e !== document.documentElement) {
          const inner = loose && css.clip !== 'auto' ? (([t, r, b, l]) => ({ left: box.left + (l || 0), top: box.top + (t || 0), right: Number.isFinite(r) ? box.left + r : box.right, bottom: Number.isFinite(b) ? box.top + b : box.bottom }))((css.clip.match(/-?[\\d.]+px|auto/g) || []).map(parseFloat)) : box;
          state.clip = meet(state.clip, inner);
        }
        if (/(auto|scroll)/.test(css.overflowX + css.overflowY) && e !== document.body && e !== document.documentElement && !e.contains(it)) state.box = meet(state.box, box);
        if (css.position !== 'static' || css.transform !== 'none') state.far = state.clip;
        const block = !/^(inline|contents|ruby)/.test(css.display);
        const cell = css.display === 'table-cell';
        const edge = cell ? '\\t' : block || e.tagName === 'BUTTON' || e.tagName === 'LABEL' || get(e, 'role') === 'button' || state.mark !== above.mark ? '\\n' : /^inline-/.test(css.display) ? ' ' : '';
        both(edge);
        const seen = box.width >= 8 && box.height >= 8 && state.clear >= 0.1 && !state.hidden && box.right + scrollX > 1 && box.bottom + scrollY > 1;
        if (seen && css.backgroundImage.includes('url(') && (e.textContent || '').trim() === '' && !(e instanceof HTMLInputElement || e instanceof HTMLSelectElement || e instanceof HTMLTextAreaElement)) picture(box, false);
        if (e instanceof HTMLTextAreaElement) {
          say(e.value || get(e, 'placeholder'), [box], state, e);
        } else if (e instanceof HTMLInputElement || e instanceof HTMLSelectElement) {
          const kind = e instanceof HTMLInputElement ? e.type : 'select';
          const value = kind === 'select' ? Array.from(e.selectedOptions, (o) => o.text).join(' ') : e.value;
          const about = [get(e, 'name'), e.id, get(e, 'aria-label'), get(e, 'placeholder'), get(e, 'autocomplete'), ...Array.from(e.labels || [], (l) => l.innerText)].join(' ');
          const personal = /^(email|tel|date|time|month|week|color|range)$/.test(kind) || /(^|\\s)(cc-|one-time-code|tel|postal-code|street|address|name|email)/.test(get(e, 'autocomplete'));
          if (!/^(hidden|password|radio|checkbox|file|image)$/.test(kind)) {
            both(' ');
            if (value.trim() === '') { if (MONEY.test(get(e, 'placeholder'))) say(get(e, 'placeholder'), [box], state, e, true); }
            else if (!personal || MONEY.test(value)) say((/^\\s*\\p{Nd}{1,3}\\s*$/u.test(value) && !NO_COUNT.test(about) ? 'Quantity: ' : '') + value, [box], state, e);
            both(' ');
          }
        } else if (e.tagName === 'IMG') {
          if (seen && get(e, 'alt').trim() !== '') { both('\\n'); say(get(e, 'alt'), [box], { ...state, color: BLACK, ground: WHITE, stops: [] }, e); both('\\n'); }
          else if (seen) picture(box, false);
        } else if (/^(IFRAME|FRAME|OBJECT|EMBED|CANVAS)$/.test(e.tagName)) {
          if (seen && box.width >= 20 && box.height >= 12) {
            if (e.tagName === 'CANVAS') unread = true;
            else frame(e);
          }
        } else {
          if (e instanceof SVGSVGElement && box.width > 4 && !(e.textContent || '').trim().match(/\\p{Nd}/u)) {
            const title = Array.from(e.children).find((kid) => kid.tagName.toLowerCase() === 'title');
            const name = get(e, 'aria-label') || (title ? title.textContent : '');
            if (name.trim() !== '') { say(name, [box], { ...state, color: BLACK, ground: WHITE, stops: [] }, e); both(' '); }
          }
          if (css.display === 'list-item') {
            drawn(e, '::marker', state);
            if (/^["']/.test(css.listStyleType)) { say(css.listStyleType.slice(1, -1), [box], state, e); both(' '); }
            else if (!/^(none|disc|circle|square)$/.test(css.listStyleType) && (e.value > 99 || (e.parentElement instanceof HTMLOListElement && e.parentElement.start > 99))) odd = true;
          }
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
    const page = { clear: 1, clip: null, far: null, box: null, doubt: false, ground: WHITE, stops: [], struck: false, turned: false, mark: '', size: 0 };

    const words = reader(true);
    words.walk(it, page);
    const named = [it, ...all(it, '[aria-label], [title], img[alt], svg title')].flatMap((e) => [get(e, 'aria-label'), get(e, 'title'), get(e, 'alt'), e.tagName.toLowerCase() === 'title' ? e.textContent : '']);
    const by = get(it, 'aria-labelledby').split(/\\s+/).map((id) => (id && document.getElementById(id) ? document.getElementById(id).innerText : ''));
    const said = [words.near.out, it instanceof HTMLInputElement && !ticks(it) ? it.value : '', ...named, ...by].map((s) => (typeof s === 'string' ? s.trim() : '')).filter((s) => s !== '');
    unread = false;
    const seen = reader(false);
    if (document.body) seen.walk(document.body, page);

    // A counter beside a number or a currency is a part of a sum.
    const BLOCK = /\\u2588[\\s.,]*\\p{Nd}|\\p{Nd}[\\s.,]*\\u2588|(?:\\p{Sc}|[A-Z]{2,3}|ر\\.?س\\.?|ريال)\\s*\\u2588|\\u2588\\s*(?:\\p{Sc}|[A-Z]{3}(?![\\p{L}])|ر\\.?س|ريال)/u;
    if ([words.near.out, seen.near.out, seen.rest.out].some((text) => BLOCK.test(text))) odd = true;
    for (const s of [words.near, seen.near, seen.rest]) s.out = s.out.replaceAll('\\u2588', '');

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
      unread: unread || odd,
    };
  })()`;
