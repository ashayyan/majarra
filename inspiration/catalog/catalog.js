// Majarra design catalog — picker logic. No dependencies, no fetch, no modules.
// Works over file:// by double-clicking references.html.
(function () {
  'use strict';

  var catalog = window.catalog;
  var REFS = 'research/refs/';

  /* ---------- state ---------- */
  var STORE_KEY = 'majarra.design-picks.v1'; // { [id]: {verdict:'Keep'|'Avoid',note:''} }
  var picks = {};
  var storageOk = true;
  try {
    var probe = '__majarra_probe__';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    var saved = localStorage.getItem(STORE_KEY);
    if (saved) picks = JSON.parse(saved) || {};
  } catch (e) { storageOk = false; picks = {}; }

  function persist() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(picks)); }
    catch (e) { storageOk = false; showStorageWarning(); }
    updatePicksCount();
  }
  function showStorageWarning() {
    var w = document.getElementById('storage-warn');
    if (w) w.hidden = false;
  }
  if (!storageOk) showStorageWarning();

  var view = 'topic';           // 'topic' | 'picks' | 'sources' | 'search'
  var topic = 'galaxy';
  var query = '';

  var byId = {};
  catalog.options.forEach(function (o) { byId[o.id] = o; });
  function optionCount(t) {
    return catalog.options.filter(function (o) { return o.topic === t; }).length;
  }
  function topicLabel(t) { return ({ github: 'GitHub', ui: 'UI', ux: 'UX' })[t] || t.charAt(0).toUpperCase() + t.slice(1); }

  /* ---------- dom helpers ---------- */
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function svgEl(tag, attrs) {
    var n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  }
  var BMK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-6-4.5L6 21z"/></svg>';
  function bookmarkBtn(id) {
    var b = el('button', 'bmk');
    b.type = 'button';
    b.innerHTML = BMK_SVG;
    syncBookmark(b, id);
    b.addEventListener('click', function (ev) {
      ev.stopPropagation();
      togglePick(id);
      syncBookmark(b, id);
      renderPicksCountOnly();
      if (dialogId === id) refreshDialogActions();
    });
    return b;
  }
  function syncBookmark(b, id) {
    var on = !!picks[id];
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.setAttribute('aria-label', (on ? 'Remove pick ' : 'Save pick ') + id);
    b.title = (on ? 'Remove ' : 'Save ') + id;
  }
  function togglePick(id) {
    if (picks[id]) delete picks[id];
    else picks[id] = { verdict: 'Keep', note: '' };
    persist();
  }
  function updatePicksCount() {
    var c = document.getElementById('picks-count');
    if (c) c.textContent = String(Object.keys(picks).length);
  }
  function renderPicksCountOnly() { updatePicksCount(); }

  /* ---------- body text cleaning ---------- */
  function cleanBody(raw) {
    var links = [];
    var t = raw;
    t = t.replace(/\((?:_taste|_sources|research|renderer|docs|apps|packages|\.\.)\/[^)]*\)/g, '');
    t = t.replace(/`([^`]*)`/g, '$1');
    t = t.replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, function (m, txt, u) { links.push({ txt: txt, u: u }); return txt; });
    t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    t = t.replace(/\((https?:[^)]+)\)/g, function (m, u) { links.push({ txt: u.replace(/^https?:\/\//, '').split('/')[0], u: u }); return ''; });
    t = t.replace(/(?:_taste|_sources|research|renderer|docs|apps|packages)\/[\w.\-/]+/g, '');
    t = t.replace(/\*\*([^*]+)\*\*/g, '$1');
    t = t.replace(/\b__([^_]+)__\b/g, '$1');
    t = t.replace(/\*([^*\n]+)\*/g, '$1');
    t = t.replace(/(^|\W)_([^_\n]+)_(?=\W|$)/g, '$1$2');
    t = t.replace(/\([^)]*\b[\w-]+\.(?:md|jpg|png|webp)\b[^)]*\)/gi, '');
    t = t.replace(/\b[\w-]+\.(?:jpg|png|webp|md)\b/gi, '');
    t = t.replace(/\(\s*\)/g, '');
    t = t.replace(/ +([,.;])/g, '$1');
    // join hard-wrapped source lines into logical units: a line starts a new
    // unit when it begins a bullet or a field label, or when the previous unit
    // ended with sentence-final punctuation; everything else is a continuation.
    var units = [];
    t.split('\n').forEach(function (line) {
      var s = line.trim();
      if (!s) { units.push(''); return; }
      var prev = units.length ? units[units.length - 1] : '';
      var startsUnit = /^[-•*]\s/.test(s) ||
        /^(Sources?|For Majarra|What it is|Values?[^:\n]*|Why it works|When to use|Don't use|Do not use):/i.test(s);
      var prevDone = prev !== '' && /[.!?…]["'”’)\]]*$/.test(prev);
      if (startsUnit || !units.length || prev === '' || prevDone) units.push(s);
      else units[units.length - 1] += ' ' + s;
    });
    return { text: units.join('\n').replace(/\n{3,}/g, '\n\n').trim(), links: links };
  }
  function tidySentence(s) {
    s = s.replace(/\s+/g, ' ').trim();
    s = s.replace(/\([^)]*$/, '').replace(/[([{,;:—-]\s*$/, '').trim();
    if (!s) return s;
    // keep only up to the end of the first complete sentence when more follow
    var m = s.match(/^(.{15,}?[.!?…])\s+\S/);
    if (m) s = m[1];
    if (s.length > 175) s = s.slice(0, 175).replace(/\s+\S*$/, '').trim() + '…';
    if (/[a-z0-9,;:]$/.test(s)) s += '…';
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  var TAKEAWAYS = {
    'GA-01': 'Label bots on tilted rings around your sun. Brighter rings show more activity.',
    'GA-02': 'Set task and token counts along fine orbit lines, like readouts on a star chart.',
    'GA-03': 'Draw the sky in one ink, with stippled planets and Arabic star names.',
  };
  function takeaway(o) {
    if (TAKEAWAYS[o.id]) return TAKEAWAYS[o.id];
    var lines = cleanBody(o.body).text.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
    var cand = '';
    var pref = lines.find(function (l) { return /^(For Majarra|What it is):/i.test(l); });
    if (pref) cand = pref.replace(/^(For Majarra|What it is):\s*/i, '');
    else cand = lines.find(function (l) { return !/^Sources?:/i.test(l); }) || '';
    cand = cand.replace(/^[-•*]\s*/, '');
    return tidySentence(cand) || 'See the full note.';
  }
  // resolve "link to original where available" by matching the plate's own
  // image first, then precise keys in the body text (domain cores, image
  // stems, numeric shot ids). No loose first-word keys: they mis-link (e.g.
  // "Dribbble" matching every Ronas shot).
  var sourceIndex = [];
  catalog.sources.forEach(function (s) {
    var keys = [];
    var m = s.name.match(/^([a-z0-9-]+)\.([a-z]{2,})$/i); if (m) keys.push(m[1]);
    var dig = s.name.match(/\d{5,}/); if (dig) keys.push(dig[0]);
    s.images.forEach(function (im) { keys.push(im.replace(/(-[0-9]+)?(-shot)?\.(jpg|png|webp)$/, '')); });
    sourceIndex.push({ s: s, keys: keys });
  });
  function linksFor(o) {
    var found = [];
    catalog.sources.forEach(function (s) {
      if (o.image && s.images.indexOf(o.image) !== -1 && s.url &&
        !found.some(function (f) { return f.url === s.url; }))
        found.push({ name: s.name, url: s.url });
    });
    var hay = o.body.toLowerCase();
    sourceIndex.forEach(function (e) {
      if (!e.s.url) return;
      if (e.keys.some(function (k) { return k && hay.indexOf(k) !== -1; })) {
        if (!found.some(function (f) { return f.url === e.s.url; }))
          found.push({ name: e.s.name, url: e.s.url });
      }
    });
    return found.slice(0, 3);
  }

  /* ---------- figures ---------- */
  function imgFig(o, big) {
    var img = el('img');
    img.src = REFS + o.image;
    img.alt = o.id + ' — ' + o.title;
    img.loading = 'lazy';
    if (big) img.className = 'dlg-img';
    return img;
  }
  function swatchFig(colors, tall) {
    var w = el('span', 'swatches' + (tall ? ' tall' : ''));
    (colors.length ? colors : ['#F8F6EE']).forEach(function (hex) {
      var row = el('span', 'swatch');
      var chip = el('i'); chip.style.background = hex;
      row.appendChild(chip);
      row.appendChild(el('code', null, hex));
      w.appendChild(row);
    });
    return w;
  }

  /* small ink diagrams for rules that have no photo */
  function exampleFig(o) {
    var box = el('span', 'example');
    var svg = svgEl('svg', { viewBox: '0 0 200 120', 'aria-hidden': 'true' });
    var line = function (x1, y1, x2, y2, extra) {
      var a = { x1: x1, y1: y1, x2: x2, y2: y2, stroke: '#172522', 'stroke-width': 1, fill: 'none' };
      for (var k in (extra || {})) a[k] = extra[k];
      return svgEl('line', a);
    };
    var rect = function (x, y, w, h, extra) {
      var a = { x: x, y: y, width: w, height: h, fill: 'none', stroke: '#172522', 'stroke-width': 1 };
      for (var k in (extra || {})) a[k] = extra[k];
      return svgEl('rect', a);
    };
    var circle = function (cx, cy, r, extra) {
      var a = { cx: cx, cy: cy, r: r, fill: 'none', stroke: '#172522', 'stroke-width': 1 };
      for (var k in (extra || {})) a[k] = extra[k];
      return svgEl('circle', a);
    };
    var kind = 'plate';
    if (o.id === 'MO-13') kind = 'few';
    else if (o.id === 'MO-14') kind = 'reduced';
    else if (o.id === 'MO-15') kind = 'tokens';
    else if (o.id === 'GH-04') kind = 'settings';
    else if (o.id === 'GH-09') kind = 'status';
    else if (o.id === 'CO-17') kind = 'accent';
    else if (o.id === 'CO-19') kind = 'gradient';
    else if (o.id === 'CO-21') kind = 'shadows';
    if (kind === 'status') {
      // illustrative run-status table: branch, CI status, time
      var head = ['BRANCH', 'CI', 'TIME'];
      [20, 96, 160].forEach(function (x, i) {
        var th = svgEl('text', { x: x, y: 30, 'font-size': 8, fill: 'rgba(23,37,34,.55)', 'font-family': 'monospace', 'letter-spacing': '.06em' });
        th.textContent = head[i];
        svg.appendChild(th);
      });
      svg.appendChild(line(14, 38, 190, 38));
      var rows = [
        ['main', 'passed', '2h', '#172522'],
        ['feature/orbit-view', 'running', 'now', '#be3f1b'],
        ['fix/rtl-scroll', 'failed', '1d', 'rgba(23,37,34,.45)'],
      ];
      rows.forEach(function (r, i) {
        var y = 54 + i * 24;
        var b = svgEl('text', { x: 20, y: y, 'font-size': 9.5, fill: '#172522', 'font-family': 'monospace' });
        b.textContent = r[0];
        var c = svgEl('circle', { cx: 92, cy: y - 3.5, r: 3.6, fill: r[3], stroke: 'none' });
        var s = svgEl('text', { x: 100, y: y, 'font-size': 9.5, fill: r[3], 'font-family': 'monospace' });
        s.textContent = r[1];
        var t = svgEl('text', { x: 160, y: y, 'font-size': 9.5, fill: 'rgba(23,37,34,.6)', 'font-family': 'monospace' });
        t.textContent = r[2];
        svg.appendChild(b); svg.appendChild(c); svg.appendChild(s); svg.appendChild(t);
        svg.appendChild(line(14, y + 8, 190, y + 8, { stroke: 'rgba(23,37,34,.15)' }));
      });
    } else if (kind === 'accent') {
      // accent restraint: a field of ink dots, exactly one vermilion
      [[36, 32], [68, 32], [100, 32], [132, 32], [164, 32],
       [36, 62], [68, 62], [100, 62], [132, 62], [164, 62],
       [36, 92], [68, 92], [100, 92], [132, 92], [164, 92]].forEach(function (p, i) {
        svg.appendChild(circle(p[0], p[1], 6, i === 7 ? { fill: '#be3f1b', stroke: 'none' } : { stroke: 'rgba(23,37,34,.4)' }));
      });
    } else if (kind === 'gradient') {
      // one graded field reserved for "needs you"
      var defs = svgEl('defs', {});
      var grad = svgEl('linearGradient', { id: 'exgrad-' + o.id, x1: '0', y1: '0', x2: '1', y2: '1' });
      grad.appendChild(svgEl('stop', { offset: '0', 'stop-color': '#f5c84c' }));
      grad.appendChild(svgEl('stop', { offset: '1', 'stop-color': '#be3f1b' }));
      defs.appendChild(grad);
      svg.appendChild(defs);
      svg.appendChild(rect(14, 14, 78, 60, { fill: 'url(#exgrad-' + o.id + ')', stroke: 'rgba(23,37,34,.35)' }));
      svg.appendChild(rect(108, 14, 78, 60, { fill: 'none', stroke: 'rgba(23,37,34,.3)' }));
      var t3 = svgEl('text', { x: 53, y: 96, 'text-anchor': 'middle', 'font-size': 8, fill: 'rgba(23,37,34,.62)', 'font-family': 'monospace' });
      t3.textContent = 'needs you';
      var t4 = svgEl('text', { x: 147, y: 96, 'text-anchor': 'middle', 'font-size': 8, fill: 'rgba(23,37,34,.62)', 'font-family': 'monospace' });
      t4.textContent = 'everything else';
      svg.appendChild(t3); svg.appendChild(t4);
    } else if (kind === 'shadows') {
      // one ink shadow at several alphas — the shadow is tinted, not grey
      [[20, .08], [80, .2], [140, .45]].forEach(function (p, i) {
        var x = p[0], a = p[1];
        svg.appendChild(rect(x + 4, 22 + a * 18, 40, 40, { fill: 'rgba(23,37,34,' + a + ')', stroke: 'none' }));
        svg.appendChild(rect(x, 18, 40, 40, { fill: '#f8f6ee' }));
      });
      var t5 = svgEl('text', { x: 100, y: 100, 'text-anchor': 'middle', 'font-size': 8, fill: 'rgba(23,37,34,.62)', 'font-family': 'monospace' });
      t5.textContent = 'same ink · 8% / 20% / 45%';
      svg.appendChild(t5);
    } else if (kind === 'few') {
      svg.appendChild(rect(10, 10, 180, 100, { stroke: 'rgba(23,37,34,.35)' }));
      [[40, 40], [70, 40], [100, 40], [130, 40], [160, 40]].forEach(function (p, i) {
        svg.appendChild(circle(p[0], p[1], 7, i === 1 ? { stroke: '#be3f1b', 'stroke-width': 1.6 } : { stroke: 'rgba(23,37,34,.4)' }));
      });
      [[55, 78], [145, 78]].forEach(function (p, i) {
        svg.appendChild(circle(p[0], p[1], 10, i === 0 ? { stroke: '#be3f1b', 'stroke-width': 1.6 } : { stroke: 'rgba(23,37,34,.4)' }));
      });
    } else if (kind === 'reduced') {
      svg.appendChild(rect(14, 14, 78, 60, { stroke: 'rgba(23,37,34,.4)' }));
      var p1 = svgEl('path', { d: 'M20 66 C 40 20, 60 20, 86 66', fill: 'none', stroke: '#172522', 'stroke-width': 1 });
      svg.appendChild(p1);
      svg.appendChild(rect(108, 14, 78, 60, { stroke: 'rgba(23,37,34,.4)' }));
      svg.appendChild(line(114, 66, 180, 66, { stroke: '#be3f1b', 'stroke-width': 1.6 }));
      var t1 = svgEl('text', { x: 53, y: 96, 'text-anchor': 'middle', 'font-size': 8, fill: 'rgba(23,37,34,.62)', 'font-family': 'monospace' });
      t1.textContent = 'travel';
      var t2 = svgEl('text', { x: 147, y: 96, 'text-anchor': 'middle', 'font-size': 8, fill: '#be3f1b', 'font-family': 'monospace' });
      t2.textContent = 'final state';
      svg.appendChild(t1); svg.appendChild(t2);
    } else if (kind === 'tokens') {
      ['150ms', 'ease-out', 'shared'].forEach(function (s, i) {
        var g = svgEl('g', {});
        var w = 52;
        g.appendChild(rect(20 + i * 58, 44, w, 30, { rx: 2 }));
        var t = svgEl('text', { x: 20 + i * 58 + w / 2, y: 63, 'text-anchor': 'middle', 'font-size': 10, fill: i === 1 ? '#be3f1b' : '#172522', 'font-family': 'monospace' });
        t.textContent = s;
        g.appendChild(t);
        svg.appendChild(g);
      });
    } else if (kind === 'settings') {
      ['Hosting: GitHub', 'Share with team', 'Branch: main'].forEach(function (s, i) {
        var y = 26 + i * 30;
        svg.appendChild(line(14, y + 18, 186, y + 18, { stroke: 'rgba(23,37,34,.2)' }));
        var t = svgEl('text', { x: 16, y: y + 10, 'font-size': 9, fill: '#172522', 'font-family': 'monospace' });
        t.textContent = s;
        svg.appendChild(t);
        svg.appendChild(rect(158, y + 2, 22, 12, { rx: 6, stroke: '#be3f1b' }));
        svg.appendChild(circle(170, y + 8, 4, { fill: '#be3f1b', stroke: 'none' }));
      });
    } else {
      // plain plate: hairline frame, sun, two orbits
      svg.appendChild(rect(10, 10, 180, 100, { stroke: 'rgba(23,37,34,.35)' }));
      svg.appendChild(circle(100, 60, 14, { fill: '#be3f1b', stroke: 'none' }));
      svg.appendChild(svgEl('ellipse', { cx: 100, cy: 60, rx: 55, ry: 20, fill: 'none', stroke: 'rgba(23,37,34,.45)', transform: 'rotate(-12 100 60)' }));
      svg.appendChild(svgEl('ellipse', { cx: 100, cy: 60, rx: 78, ry: 30, fill: 'none', stroke: 'rgba(23,37,34,.3)', transform: 'rotate(-12 100 60)' }));
      svg.appendChild(circle(152, 46, 3.4, { fill: '#172522', stroke: 'none' }));
      svg.appendChild(circle(48, 74, 2.8, { fill: '#172522', stroke: 'none' }));
    }
    box.appendChild(svg);
    return box;
  }

  /* ---------- demos (user-triggered play/replay) ---------- */
  var DEMOS = {
    'MO-01': function (stage) {
      stage.appendChild(el('span', 'dm-chip', 'Approve'));
      return 1400;
    },
    'MO-02': function (stage) {
      var d = el('span', 'dm-dot go'); stage.appendChild(d); return 700;
    },
    'MO-03': function (stage) {
      'Every follow-up, sorted on time.'.split(' ').forEach(function (w) {
        stage.appendChild(el('span', 'dm-word', w));
      });
      return 1600;
    },
    'MO-04': function (stage) {
      ['Plan drafted', 'Keys stored', 'First task queued'].forEach(function (s, i) {
        var r = el('span', 'dm-row'); r.style.top = (4 + i * 14) + 'px';
        r.appendChild(el('span', null, s));
        r.appendChild(el('span', 'dm-check', '✓'));
        stage.appendChild(r);
      });
      return 1600;
    },
    'MO-08': function (stage) {
      var r = el('span', 'dm-ring'); r.appendChild(el('i'));
      stage.appendChild(r);
      stage.appendChild(el('span', null, ''));
      var lab = el('span', 'dm-row'); lab.style.opacity = '1'; lab.style.left = '34px'; lab.style.top = '14px';
      lab.textContent = 'live';
      stage.appendChild(lab);
      return 4600;
    },
    'MO-09': function (stage) {
      var n = el('span', 'dm-num', '0 tok'); stage.appendChild(n);
      stage._counter = n;
      return 1600;
    },
    'MO-10': function (stage) {
      var svg = svgEl('svg', { 'class': '', viewBox: '0 0 180 44', preserveAspectRatio: 'none' });
      svg.setAttribute('class', 'dm-path');
      svg.appendChild(svgEl('path', { 'class': 'route', d: 'M4 34 C 50 4, 110 44, 172 12', fill: 'none', stroke: '#172522', 'stroke-width': 1.2 }));
      svg.appendChild(svgEl('circle', { 'class': 'end', cx: 172, cy: 12, r: 3.5, fill: '#be3f1b' }));
      stage.appendChild(svg);
      return 1700;
    },
    'AN-07': function (stage) {
      stage.appendChild(el('span', 'dm-sun'));
      var wrap = el('span', 'dm-orbit');
      wrap.style.cssText = 'position:absolute;left:50%;top:50%;width:0;height:0;';
      var p = el('span', 'dm-planet');
      p.style.cssText = 'position:absolute;left:0;top:-18px;width:8px;height:8px;border-radius:50%;background:#172522;margin-left:-4px;';
      wrap.appendChild(p);
      stage.appendChild(wrap);
      return 4600;
    },
    'AN-15': function (stage) {
      stage.appendChild(el('span', 'dm-focus', 'Majarra'));
      return 1600;
    },
  };

  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function runDemo(stage) {
    stage.classList.remove('run');
    void stage.offsetWidth;
    stage.classList.add('run');
    if (stage._timer) { clearTimeout(stage._timer); stage._timer = null; }
    if (stage._raf) { cancelAnimationFrame(stage._raf); stage._raf = null; }
    // MO-09 counter — reduced motion lands on the final value, no travel
    var counter = stage._counter;
    if (counter) {
      var target = 13600;
      if (reduced) counter.textContent = target.toLocaleString('en-US') + ' tok';
      else {
        var t0 = performance.now(), dur = 1400;
        var tick = function (now) {
          var k = Math.min(1, (now - t0) / dur);
          counter.textContent = Math.round(target * k).toLocaleString('en-US') + ' tok';
          if (k < 1) stage._raf = requestAnimationFrame(tick);
        };
        stage._raf = requestAnimationFrame(tick);
      }
    }
    // auto-release infinite demos
    var ms = stage._dur || 1500;
    var loop = stage._loop;
    if (loop) stage._timer = setTimeout(function () { stage.classList.remove('run'); }, ms);
  }

  function demoStrip(o, large) {
    var bar = el('div', 'demo-bar');
    var stage = el('div', 'demo-stage' + (large ? ' lg' : ''));
    var build = DEMOS[o.id];
    var dur = build(stage) || 1500;
    stage._dur = dur;
    stage._loop = (o.id === 'MO-08' || o.id === 'AN-07');
    var btn = el('button', 'demo-play', '▶ Play');
    btn.type = 'button';
    btn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      runDemo(stage);
      btn.textContent = '↻ Replay';
    });
    bar.appendChild(btn);
    bar.appendChild(stage);
    return bar;
  }

  /* ---------- plate ---------- */
  function figure(o) {
    if (o.topic === 'colors' && o.colors && o.colors.length) return swatchFig(o.colors, false);
    if (o.image) { var f = el('span', 'frame'); f.appendChild(imgFig(o)); return f; }
    var f2 = el('span', 'frame'); f2.appendChild(exampleFig(o)); return f2;
  }

  function plate(o) {
    var art = el('article', 'plate');
    art.dataset.id = o.id;

    var fig = el('button', 'plate-fig');
    fig.type = 'button';
    fig.setAttribute('aria-label', 'Open ' + o.id + ' — ' + o.title);
    fig.appendChild(figure(o));
    fig.addEventListener('click', function () { openDialog(o); });
    art.appendChild(fig);

    var meta = el('div', 'plate-meta');
    var left = el('div');
    var idEl = el('span', 'plate-id', o.id);
    left.appendChild(idEl);
    if (view === 'search') left.appendChild(el('span', 'plate-topic', ' · ' + o.topic));
    left.appendChild(el('h3', null, o.title));
    meta.appendChild(left);
    meta.appendChild(bookmarkBtn(o.id));
    art.appendChild(meta);

    art.appendChild(el('p', 'takeaway', takeaway(o)));

    // fonts: live Arabic specimen; motion/animation: replayable demo strip
    if (o.topic === 'fonts') {
      var sp = el('div', 'specimen');
      sp.setAttribute('lang', 'ar'); sp.setAttribute('dir', 'rtl');
      var w1 = el('span', 'word rp', 'مجرة'); w1.appendChild(el('span', 'fname', 'Readex Pro — bundled'));
      var w2 = el('span', 'word plex', 'مجرة'); w2.appendChild(el('span', 'fname', 'IBM Plex Sans Arabic — bundled'));
      sp.appendChild(w1); sp.appendChild(w2);
      art.appendChild(sp);
    }
    if (DEMOS[o.id]) art.appendChild(demoStrip(o, false));

    return art;
  }

  /* ---------- dialog ---------- */
  var dlg = document.getElementById('dlg');
  var dialogId = null;

  function refreshDialogActions() { if (dialogId && byId[dialogId]) fillDialogActions(byId[dialogId]); }

  function fillDialogActions(o) {
    var box = document.getElementById('dlg-actions');
    box.style.display = 'flex';
    box.textContent = '';
    var saved = !!picks[o.id];

    var save = el('button', 'savebtn');
    save.type = 'button';
    save.innerHTML = BMK_SVG;
    save.appendChild(document.createTextNode(saved ? ' Remove from picks' : ' Save to picks'));
    save.setAttribute('aria-pressed', saved ? 'true' : 'false');
    save.addEventListener('click', function () {
      togglePick(o.id);
      refreshDialogActions();
      // sync the plate's bookmark without re-rendering the background grid,
      // so focus stays inside the dialog and Escape returns focus correctly
      var bmk = document.querySelector('.plate[data-id="' + o.id + '"] .bmk');
      if (bmk) syncBookmark(bmk, o.id);
      if (view === 'picks') renderPicks();
      var ns = box.querySelector('.savebtn');
      if (ns) ns.focus();
    });
    box.appendChild(save);

    if (saved) {
      var vs = el('span', 'verdicts');
      [['Keep', 'keep'], ['Avoid', 'avoid']].forEach(function (pair) {
        var b = el('button', pair[1], pair[0]);
        b.type = 'button';
        b.setAttribute('aria-pressed', picks[o.id].verdict === pair[0] ? 'true' : 'false');
        b.addEventListener('click', function () {
          picks[o.id].verdict = pair[0];
          persist();
          refreshDialogActions();
        });
        vs.appendChild(b);
      });
      box.appendChild(vs);

      var nf = el('div', 'notefield');
      nf.style.flexBasis = '100%';
      var lb = el('label', null, 'Note for this pick (e.g. “slower”, “for dark mode only”)');
      lb.htmlFor = 'dlg-note';
      var ta = el('textarea'); ta.id = 'dlg-note';
      ta.value = picks[o.id].note || '';
      ta.placeholder = 'optional note…';
      ta.addEventListener('input', function () { picks[o.id].note = ta.value; persist(); });
      nf.appendChild(lb); nf.appendChild(ta);
      box.appendChild(nf);
    }
  }

  function openDialog(o) {
    dialogId = o.id;
    document.getElementById('dlg-id').textContent = o.id;
    document.getElementById('dlg-title').textContent = o.title;

    var body = document.getElementById('dlg-body');
    body.textContent = '';

    // figure
    var fig = el('div', 'dlg-fig');
    if (o.topic === 'colors' && o.colors && o.colors.length) fig.appendChild(swatchFig(o.colors, true));
    else if (o.image) fig.appendChild(imgFig(o, true));
    else fig.appendChild(exampleFig(o));
    body.appendChild(fig);

    // demo (larger stage)
    if (DEMOS[o.id]) body.appendChild(demoStrip(o, true));

    // fonts: live specimen again, larger
    if (o.topic === 'fonts') {
      var sp = el('div', 'specimen');
      sp.setAttribute('lang', 'ar'); sp.setAttribute('dir', 'rtl');
      var w1 = el('span', 'word rp', 'مجرة'); w1.style.fontSize = '44px';
      w1.appendChild(el('span', 'fname', 'Readex Pro — bundled with the app'));
      var w2 = el('span', 'word plex', 'مجرة'); w2.style.fontSize = '44px';
      w2.appendChild(el('span', 'fname', 'IBM Plex Sans Arabic — bundled with the app'));
      sp.appendChild(w1); sp.appendChild(w2);
      body.appendChild(sp);
    }

    // full readable option text
    var cleaned = cleanBody(o.body);
    var txt = el('div', 'dlg-text');
    cleaned.text.split(/\n\s*\n/).forEach(function (block) {
      var lines = block.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
      if (!lines.length) return;
      var isList = lines.every(function (l) { return /^[-•*]/.test(l); });
      if (isList) {
        var ul = el('ul');
        lines.forEach(function (l) { ul.appendChild(el('li', null, l.replace(/^[-•*]\s*/, ''))); });
        txt.appendChild(ul);
      } else {
        lines.forEach(function (l) {
          var p = el('p', /^Sources?:/i.test(l) ? 'srcline' : null, l.replace(/^[-•*]\s*/, '• '));
          txt.appendChild(p);
        });
      }
    });
    body.appendChild(txt);

    // links
    var linkBox = el('div', 'dlg-links');
    linksFor(o).forEach(function (l) {
      var a = el('a', null, l.name + ' ↗');
      a.href = l.url; a.target = '_blank'; a.rel = 'noopener';
      linkBox.appendChild(a);
    });
    cleaned.links.forEach(function (l) {
      var a = el('a', null, l.txt + ' ↗');
      a.href = l.u; a.target = '_blank'; a.rel = 'noopener';
      linkBox.appendChild(a);
    });
    if (o.image) {
      var a2 = el('a', null, 'open image file ↗');
      a2.href = REFS + o.image; a2.target = '_blank'; a2.rel = 'noopener';
      linkBox.appendChild(a2);
    }
    if (linkBox.childNodes.length) body.appendChild(linkBox);

    fillDialogActions(o);
    body.scrollTop = 0;

    if (typeof dlg.showModal === 'function') dlg.showModal();
    dlg.querySelector('.dlg-close').focus();
  }

  document.getElementById('dlg-close').addEventListener('click', function () { dlg.close(); });
  dlg.addEventListener('close', function () { dialogId = null; });
  dlg.addEventListener('click', function (e) {
    // click on the backdrop (dialog element itself) closes
    if (e.target === dlg) dlg.close();
  });

  /* ---------- grid render ---------- */
  var grid = document.getElementById('grid');
  var headTitle = document.getElementById('sect-title');
  var headCount = document.getElementById('sect-count');

  function renderGrid() {
    grid.textContent = '';
    var list;
    if (view === 'search') {
      var q = query.toLowerCase();
      list = catalog.options.filter(function (o) {
        return (o.id + ' ' + o.title + ' ' + o.body).toLowerCase().indexOf(q) !== -1;
      });
      headTitle.textContent = 'Search';
      headCount.textContent = list.length + (list.length === 1 ? ' result' : ' results');
    } else {
      list = catalog.options.filter(function (o) { return o.topic === topic; });
      headTitle.textContent = topicLabel(topic);
      headCount.textContent = list.length + ' options';
    }
    list.forEach(function (o) { grid.appendChild(plate(o)); });
    if (!list.length) grid.appendChild(el('p', 'results-note', 'Nothing matches — try a different term.'));
  }

  /* ---------- picks view ---------- */
  var picksView = document.getElementById('picks-view');
  function renderPicks() {
    var wrap = document.getElementById('picks-list');
    wrap.textContent = '';
    var ids = Object.keys(picks).filter(function (id) { return byId[id]; });
    if (!ids.length) {
      wrap.appendChild(el('p', 'picks-empty', 'No picks yet. Browse the catalog and tap the bookmark on anything worth keeping.'));
      return;
    }
    topics().forEach(function (t) {
      var group = ids.filter(function (id) { return byId[id].topic === t; });
      if (!group.length) return;
      var g = el('section', 'pick-group');
      g.appendChild(el('h3', null, topicLabel(t)));
      group.forEach(function (id) {
        var o = byId[id];
        var row = el('div', 'pick');

        var th = el('span', 'thumb');
        if (o.image) { var im = el('img'); im.src = REFS + o.image; im.alt = ''; th.appendChild(im); }
        else if (o.colors && o.colors.length) {
          var sw = el('span', 'sw');
          o.colors.slice(0, 5).forEach(function (hex) { var i = el('i'); i.style.background = hex; sw.appendChild(i); });
          th.appendChild(sw);
        } else th.appendChild(el('span', 'plate-id', o.id.slice(0, 2)));
        row.appendChild(th);

        var ttl = el('div', 'title');
        ttl.appendChild(el('span', 'plate-id', o.id));
        ttl.appendChild(document.createTextNode(o.title));
        row.appendChild(ttl);

        var vs = el('span', 'verdicts');
        [['Keep', 'keep'], ['Avoid', 'avoid']].forEach(function (pair) {
          var b = el('button', pair[1], pair[0]);
          b.type = 'button';
          b.setAttribute('aria-pressed', picks[id].verdict === pair[0] ? 'true' : 'false');
          b.addEventListener('click', function () {
            picks[id].verdict = pair[0]; persist(); renderPicks();
          });
          vs.appendChild(b);
        });
        row.appendChild(vs);

        var ta = el('textarea');
        ta.value = picks[id].note || '';
        ta.setAttribute('aria-label', 'Note for ' + id);
        ta.placeholder = 'note…';
        ta.addEventListener('input', function () { picks[id].note = ta.value; persist(); });
        row.appendChild(ta);

        var rm = el('button', 'rmbtn', 'Remove');
        rm.type = 'button';
        rm.addEventListener('click', function () {
          delete picks[id]; persist(); renderPicks();
          if (view === 'topic' || view === 'search') renderGrid();
        });
        row.appendChild(rm);

        g.appendChild(row);
      });
      wrap.appendChild(g);
    });
  }

  function exportMarkdown() {
    var ids = Object.keys(picks).filter(function (id) { return byId[id]; });
    var lines = ['# Majarra design picks', '', 'Exported ' + new Date().toISOString().slice(0, 10) + ' from references.html — Majarra design catalog.', ''];
    if (!ids.length) lines.push('_(no picks saved)_');
    topics().forEach(function (t) {
      var group = ids.filter(function (id) { return byId[id].topic === t; });
      if (!group.length) return;
      lines.push('## ' + topicLabel(t), '');
      group.forEach(function (id) {
        var o = byId[id], p = picks[id];
        var line = '- **' + o.id + ' — ' + o.title + '** · ' + (p.verdict || 'Keep');
        lines.push(line);
        if (p.note && p.note.trim())
          lines.push('', ...p.note.split('\n').map(function (part) { return '      ' + part; }), '');
      });
      lines.push('');
    });
    var blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    var a = el('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'majarra-design-picks.md';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 400);
  }

  /* ---------- sources view ---------- */
  var sourcesView = document.getElementById('sources-view');
  function renderSources() {
    var wrap = document.getElementById('sources-list');
    wrap.textContent = '';
    var order = ['Supplied sites', 'Space & agent sites', 'Flow captures', 'Graphic pieces'];
    order.forEach(function (gname) {
      var items = catalog.sources.filter(function (s) { return s.group === gname; });
      if (!items.length) return;
      var g = el('section', 'src-group');
      g.appendChild(el('h3', null, gname + ' · ' + items.length));
      items.forEach(function (s) {
        var row = el('div', 'src');
        var ims = el('div', 'src-imgs');
        s.images.slice(0, 4).forEach(function (im) {
          var b = el('button');
          b.type = 'button';
          b.setAttribute('aria-label', 'Preview ' + s.name);
          var img = el('img'); img.src = REFS + im; img.alt = ''; img.loading = 'lazy';
          b.appendChild(img);
          b.addEventListener('click', function () { openSourceDialog(s); });
          ims.appendChild(b);
        });
        row.appendChild(ims);
        var info = el('div');
        var h = el('h4');
        if (s.url) {
          var a = el('a', null, s.name + ' ↗');
          a.href = s.url; a.target = '_blank'; a.rel = 'noopener';
          h.appendChild(a);
        } else {
          h.appendChild(document.createTextNode(s.name + ' '));
          var la = el('a', 'src-link', '(local image)');
          la.href = REFS + s.images[0]; la.target = '_blank'; la.rel = 'noopener';
          h.appendChild(la);
        }
        if (s.partial) h.appendChild(el('span', 'partial-tag', 'partial capture'));
        info.appendChild(h);
        info.appendChild(el('p', null, s.takeaway));
        row.appendChild(info);
        g.appendChild(row);
      });
      wrap.appendChild(g);
    });
  }

  function openSourceDialog(s) {
    dialogId = null;
    document.getElementById('dlg-id').textContent = 'SOURCE';
    document.getElementById('dlg-title').textContent = s.name + (s.partial ? ' (partial capture)' : '');
    var body = document.getElementById('dlg-body');
    body.textContent = '';
    s.images.forEach(function (im) {
      var img = el('img');
      img.src = REFS + im; img.alt = s.name + ' — ' + im;
      img.className = 'dlg-img';
      body.appendChild(img);
      body.appendChild(el('p', 'srcline', im));
    });
    var txt = el('div', 'dlg-text');
    txt.appendChild(el('p', null, s.takeaway));
    body.appendChild(txt);
    var linkBox = el('div', 'dlg-links');
    if (s.url) {
      var a = el('a', null, s.url + ' ↗');
      a.href = s.url; a.target = '_blank'; a.rel = 'noopener';
      linkBox.appendChild(a);
    }
    body.appendChild(linkBox);
    var abox = document.getElementById('dlg-actions');
    abox.textContent = '';
    abox.style.display = 'none';
    body.scrollTop = 0;
    if (typeof dlg.showModal === 'function') dlg.showModal();
    dlg.querySelector('.dlg-close').focus();
  }

  /* ---------- view switching ---------- */
  var topics = function () { return catalog.topics; };
  var topicView = document.getElementById('topic-view');
  var navBox = document.getElementById('topnav');

  function setView(v, t) {
    view = v;
    if (t) topic = t;
    var isCat = (v === 'topic' || v === 'search');
    topicView.classList.toggle('hidden', !isCat);
    picksView.classList.toggle('hidden', v !== 'picks');
    sourcesView.classList.toggle('hidden', v !== 'sources');
    document.getElementById('btn-sources').setAttribute('aria-pressed', v === 'sources' ? 'true' : 'false');
    navBox.querySelectorAll('.tbtn').forEach(function (b) {
      b.setAttribute('aria-pressed', (v === 'topic' && b.dataset.topic === topic) ? 'true' : 'false');
    });
    var sel = document.getElementById('topic-select');
    if (sel) sel.value = (v === 'topic') ? topic : '';
    if (v === 'topic') renderGrid();
    if (v === 'search') renderGrid();
    if (v === 'picks') renderPicks();
    if (v === 'sources') renderSources();
  }

  catalog.topics.forEach(function (t) {
    var b = el('button', 'tbtn');
    b.type = 'button';
    b.dataset.topic = t;
    b.setAttribute('aria-pressed', 'false');
    b.appendChild(document.createTextNode(topicLabel(t)));
    b.appendChild(el('span', 'n', String(optionCount(t))));
    b.addEventListener('click', function () {
      searchInput.value = '';
      query = '';
      setView('topic', t);
    });
    navBox.appendChild(b);
  });

  // mobile topic select — mirrors the text nav, placeholder on other views
  var sel = document.getElementById('topic-select');
  if (sel) {
    var ph = el('option', null, 'Choose topic'); ph.value = '';
    sel.appendChild(ph);
    catalog.topics.forEach(function (t) {
      var op = el('option', null, topicLabel(t)); op.value = t;
      sel.appendChild(op);
    });
    sel.addEventListener('change', function () {
      if (!sel.value) return;
      searchInput.value = '';
      query = '';
      setView('topic', sel.value);
    });
  }

  function backToBrowse() {
    if (query) setView('search'); else setView('topic', topic);
  }
  document.getElementById('btn-sources').addEventListener('click', function () { setView('sources'); });
  document.getElementById('btn-sources-back').addEventListener('click', backToBrowse);
  document.getElementById('btn-picks').addEventListener('click', function () { setView('picks'); });
  document.getElementById('btn-browse').addEventListener('click', backToBrowse);
  document.getElementById('btn-export').addEventListener('click', exportMarkdown);

  var searchInput = document.getElementById('search');
  searchInput.addEventListener('input', function () {
    query = searchInput.value.trim();
    if (query) { if (view !== 'search') setView('search'); else renderGrid(); }
    else if (view === 'search') setView('topic', topic);
  });

  /* ---------- init ---------- */
  updatePicksCount();
  setView('topic', 'galaxy');
})();
