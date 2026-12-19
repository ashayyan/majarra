/**
 * The phone page (2026-12-19): a small web page the server serves so the person can chat with
 * their server's bots from the phone's browser. Read-and-send only: the chats list, one chat,
 * and a box to send a message. A native phone app comes later.
 *
 * The page holds no data until it is paired: the person types the one-time code that
 * `majarra-server phone` prints. The page then makes an Ed25519 key in the browser (WebCrypto,
 * not extractable), keeps it in IndexedDB, and signs every request with it exactly as the desktop
 * does. Strict CSP: only this page's own script and style, no inline code, no other origin.
 * Text from the server is only ever set with textContent.
 */

export const PHONE_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export const PHONE_HTML = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="dark light">
<title>Majarra</title>
<link rel="stylesheet" href="/phone.css">
<script src="/phone.js" defer></script>
</head>
<body>
<header><h1 id="title">مجرة</h1><button id="back" type="button" hidden></button></header>
<main>
<section id="pair" hidden>
<p id="pair-intro"></p>
<label for="code" id="code-label"></label>
<input id="code" dir="ltr" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="12">
<button id="pair-go" type="button"></button>
</section>
<section id="chats" hidden>
<ul id="chat-list"></ul>
<div class="compose">
<label for="bot" id="bot-label"></label>
<select id="bot"></select>
<textarea id="first" rows="3"></textarea>
<button id="start" type="button"></button>
</div>
<button id="forget" type="button" class="quiet"></button>
</section>
<section id="chat" hidden>
<ol id="messages"></ol>
<p id="running" hidden></p>
<div class="compose">
<textarea id="text" rows="3"></textarea>
<button id="send" type="button"></button>
</div>
</section>
<p id="status" role="status"></p>
</main>
</body>
</html>
`;

export const PHONE_CSS = `:root{color-scheme:dark light;--bg:#0b1020;--fg:#e8ecf6;--muted:#9aa4bd;--line:#26304a;--accent:#f2b84b}
@media (prefers-color-scheme:light){:root{--bg:#f7f7fb;--fg:#141826;--muted:#5b6478;--line:#d8dce8;--accent:#9a5b00}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif}
header{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid var(--line)}
h1{font-size:20px;margin:0}main{padding:16px;max-width:720px;margin:0 auto}
input,select,textarea{width:100%;font:inherit;padding:10px;border:1px solid var(--line);border-radius:10px;background:transparent;color:inherit;margin:6px 0}
button{font:inherit;padding:10px 16px;border-radius:10px;border:1px solid var(--accent);background:var(--accent);color:#141826;min-height:44px}
button.quiet,#back{background:transparent;color:var(--fg);border-color:var(--line)}
ul,ol{list-style:none;padding:0;margin:0}
#chat-list li button{width:100%;text-align:start;background:transparent;color:var(--fg);border:1px solid var(--line);margin:4px 0}
#messages li{padding:10px 12px;border-radius:12px;margin:8px 0;white-space:pre-wrap;overflow-wrap:anywhere;border:1px solid var(--line)}
#messages li.user{margin-inline-start:15%}#messages li.assistant{margin-inline-end:15%}
.compose{margin-top:16px}#status,#running{color:var(--muted)}
`;

export const PHONE_JS = `'use strict';
(() => {
  const WORDS = {
    ar: {
      pairIntro: 'اكتب رمز الربط الذي يطبعه الأمر majarra-server phone على خادمك. يصلح الرمز مرة واحدة ولمدة 10 دقائق.',
      code: 'رمز الربط', pair: 'اربط هذا الهاتف', paired: 'ربطنا هذا الهاتف.', pairFailed: 'تعذّر الربط. اطبع رمزًا جديدًا ثم حاول مرة أخرى.',
      noCrypto: 'هذا المتصفح لا يدعم مفاتيح Ed25519. حدّثه ثم حاول مرة أخرى.',
      bot: 'البوت', first: 'رسالتك الأولى', start: 'ابدأ محادثة', send: 'أرسل', back: 'رجوع', forget: 'افصل هذا الهاتف',
      noChats: 'لا محادثات بعد. اختر بوتًا واكتب رسالة لتبدأ.', running: 'البوت يكتب…', failed: 'تعذّر الإرسال. حاول مرة أخرى.',
      loadFailed: 'تعذّر الوصول إلى الخادم.', busy: 'البوت ما زال يرد. انتظر حتى ينتهي.', error: 'توقّف الرد: ', unpaired: 'لم يعد الخادم يعرف هذا الهاتف. اربطه من جديد.'
    },
    en: {
      pairIntro: 'Type the pairing code that majarra-server phone prints on your server. It works once, for 10 minutes.',
      code: 'Pairing code', pair: 'Pair this phone', paired: 'This phone is paired.', pairFailed: "Couldn't pair. Print a new code and try again.",
      noCrypto: "This browser doesn't support Ed25519 keys. Update it and try again.",
      bot: 'Bot', first: 'Your first message', start: 'Start a chat', send: 'Send', back: 'Back', forget: 'Unpair this phone',
      noChats: 'No chats yet. Pick a bot and write a message to start.', running: 'The bot is writing…', failed: "Couldn't send. Try again.",
      loadFailed: "Couldn't reach the server.", busy: 'The bot is still answering. Wait until it finishes.', error: 'The reply stopped: ', unpaired: 'The server no longer knows this phone. Pair it again.'
    }
  };
  const lang = (navigator.language || 'ar').toLowerCase().startsWith('ar') ? 'ar' : 'en';
  const w = WORDS[lang];
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  const $ = (id) => document.getElementById(id);
  const say = (text) => { $('status').textContent = text; };
  for (const [id, key] of [['pair-intro', 'pairIntro'], ['code-label', 'code'], ['pair-go', 'pair'], ['bot-label', 'bot'], ['start', 'start'], ['send', 'send'], ['back', 'back'], ['forget', 'forget'], ['running', 'running']]) $(id).textContent = w[key];
  $('first').placeholder = w.first;

  // IndexedDB keeps the CryptoKey itself; its private half can never be read out.
  const store = () => new Promise((resolve, reject) => {
    const open = indexedDB.open('majarra-phone', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('kv');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  const kv = async (mode, fn) => {
    const db = await store();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('kv', mode);
      const req = fn(tx.objectStore('kv'));
      tx.oncomplete = () => resolve(req && req.result);
      tx.onerror = () => reject(tx.error);
    });
  };
  const getDevice = () => kv('readonly', (s) => s.get('device'));
  const setDevice = (d) => kv('readwrite', (s) => s.put(d, 'device'));
  const dropDevice = () => kv('readwrite', (s) => s.delete('device'));

  const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const b64url = (buf) => b64(buf).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  const enc = new TextEncoder();

  class Refused extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }

  async function api(method, path, body) {
    const device = await getDevice();
    if (!device) throw new Refused(401, 'UNKNOWN_DEVICE');
    const text = body === undefined ? '' : JSON.stringify(body);
    const time = String(Date.now());
    const nonce = b64url(crypto.getRandomValues(new Uint8Array(18)));
    const sha = hex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
    const signing = ['majarra-own-server/1', method, path, time, nonce, sha].join('\\n');
    const signature = b64(await crypto.subtle.sign({ name: 'Ed25519' }, device.privateKey, enc.encode(signing)));
    const res = await fetch(path, {
      method,
      headers: { 'content-type': 'application/json', 'x-majarra-device': device.deviceId, 'x-majarra-time': time, 'x-majarra-nonce': nonce, 'x-majarra-signature': signature },
      body: body === undefined ? undefined : text,
      cache: 'no-store',
      credentials: 'omit'
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Refused(res.status, typeof data.error === 'string' ? data.error : 'REFUSED');
    return data;
  }

  const show = (id) => { for (const s of ['pair', 'chats', 'chat']) $(s).hidden = s !== id; $('back').hidden = id !== 'chat'; };
  let open = null;
  let timer = null;

  async function pair() {
    const code = $('code').value.trim().toUpperCase();
    try {
      const keys = await crypto.subtle.generateKey({ name: 'Ed25519' }, false, ['sign', 'verify']);
      const publicKey = b64(await crypto.subtle.exportKey('spki', keys.publicKey));
      const res = await fetch('/v1/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, publicKey, name: 'Phone' }), credentials: 'omit' });
      if (!res.ok) throw new Error('refused');
      const { deviceId } = await res.json();
      await setDevice({ deviceId, privateKey: keys.privateKey });
      say(w.paired);
      await chats();
    } catch (e) {
      say(e instanceof DOMException && e.name === 'NotSupportedError' ? w.noCrypto : w.pairFailed);
    }
  }

  async function chats() {
    open = null;
    clearTimeout(timer);
    try {
      const [{ bots }, { chats: list }] = await Promise.all([api('GET', '/v1/bots'), api('GET', '/v1/chats')]);
      const select = $('bot');
      select.replaceChildren(...bots.map((b) => Object.assign(document.createElement('option'), { value: b.id, textContent: b.name })));
      const ul = $('chat-list');
      if (list.length === 0) ul.replaceChildren(Object.assign(document.createElement('li'), { textContent: w.noChats }));
      else ul.replaceChildren(...list.map((c) => {
        const li = document.createElement('li');
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = c.title;
        b.addEventListener('click', () => void chat(c.id));
        li.append(b);
        return li;
      }));
      show('chats');
      say('');
    } catch (e) { failed(e); }
  }

  async function chat(id) {
    open = id;
    clearTimeout(timer);
    try {
      const c = await api('GET', '/v1/chats/' + id);
      if (open !== id) return;
      $('title').textContent = c.title;
      $('messages').replaceChildren(...c.messages.map((m) => Object.assign(document.createElement('li'), { className: m.role, textContent: m.text })));
      $('running').hidden = !c.running;
      say(c.error ? w.error + c.error : '');
      show('chat');
      if (c.running) timer = setTimeout(() => void chat(id), 3000);
    } catch (e) { failed(e); }
  }

  async function start() {
    const text = $('first').value;
    if (!text.trim()) return;
    try {
      const { chatId } = await api('POST', '/v1/chats', { botId: $('bot').value, text });
      $('first').value = '';
      await chat(chatId);
    } catch (e) { failed(e, w.failed); }
  }

  async function send() {
    const text = $('text').value;
    if (!text.trim() || open === null) return;
    try {
      await api('POST', '/v1/chats/' + open + '/messages', { text });
      $('text').value = '';
      await chat(open);
    } catch (e) { failed(e, e instanceof Refused && e.code === 'BUSY' ? w.busy : w.failed); }
  }

  function failed(e, words) {
    if (e instanceof Refused && (e.code === 'UNKNOWN_DEVICE' || e.code === 'BAD_SIGNATURE')) {
      void dropDevice();
      show('pair');
      say(w.unpaired);
      return;
    }
    say(words || w.loadFailed);
  }

  $('pair-go').addEventListener('click', () => void pair());
  $('start').addEventListener('click', () => void start());
  $('send').addEventListener('click', () => void send());
  const home = lang === 'ar' ? 'مجرة' : 'Majarra';
  $('back').addEventListener('click', () => { $('title').textContent = home; void chats(); });
  $('forget').addEventListener('click', async () => {
    try { await api('DELETE', '/v1/devices/self'); } catch { /* gone already */ }
    await dropDevice();
    show('pair');
  });
  void getDevice().then((d) => (d ? chats() : show('pair')), () => show('pair'));
})();
`;
