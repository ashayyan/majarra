// Design-evidence capture for Majarra redesign research.
// Usage: node capture.mjs [slug ...]   (no args = all sites)
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(path.join(import.meta.dirname, '../../../node_modules/.pnpm/playwright@1.65.2/node_modules/playwright/index.js'));
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.join(import.meta.dirname, '..', 'img');
const RAW = path.join(import.meta.dirname, 'raw');

const SITES = [
  { slug: 'probably-dev', url: 'https://www.probably.dev/' },
  { slug: 'uxis-company', url: 'https://www.uxis.company/' },
  { slug: 'exyte', url: 'https://exyte.com/' },
  { slug: 'ctrl-xyz', url: 'https://ctrl.xyz/' },
  { slug: 'readymag-tiktok', url: 'https://readymag.com/readymag/tiktok/' },
  { slug: 'leeholmes', url: 'https://www.leeholmes.uk/' },
  { slug: 'woday', url: 'https://www.woday.app/' },
  { slug: 'tirus', url: 'https://tirus.app/' },
  { slug: 'awwwards-booleansequence', url: 'https://www.awwwards.com/sites/booleansequence' },
  { slug: 'dribbble-crm-25742359', url: 'https://dribbble.com/shots/25742359-CRM-Dashboard-App-Design' },
  { slug: 'dribbble-saas-crm-27470211', url: 'https://dribbble.com/shots/27470211-B2B-SaaS-Web-CRM-Dashboard' },
  { slug: 'dribbble-saas-dash-27521700', url: 'https://dribbble.com/shots/27521700-B2B-SaaS-Web-Dashboard' },
  { slug: 'dribbble-saas-admin-27539233', url: 'https://dribbble.com/shots/27539233-B2B-SaaS-Admin-Dashboard' },
  { slug: 'dribbble-saas-crm-27813493', url: 'https://dribbble.com/shots/27813493-B2B-Website-SaaS-CRM-Platform' },
  { slug: 'tobia-donadon-construct', url: 'https://www.tobiadonadon.com/projects/construct/material/guides/set-up-the-tools' },
  { slug: 'agenta', url: 'https://agenta.ai/' },
  { slug: 'openclaw', url: 'https://openclaw.ai/' },
  { slug: 'hermesagent', url: 'https://hermesagent.com/' },
  { slug: 'rakazo', url: 'https://rakazo.com/' },
  { slug: 'reflow', url: 'https://www.reflow.ai/' },
  { slug: 'sai-work', url: 'https://www.sai.work/' },
];

const EXTRACT = () => {
  const pick = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const cs = getComputedStyle(el);
    return {
      text: (el.innerText || '').trim().slice(0, 300),
      fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight,
      letterSpacing: cs.letterSpacing, textTransform: cs.textTransform, lineHeight: cs.lineHeight,
      color: cs.color,
    };
  };
  const rootCS = getComputedStyle(document.documentElement);
  const cssVars = {};
  for (let i = 0; i < rootCS.length; i++) {
    const n = rootCS[i];
    if (n.startsWith('--')) cssVars[n] = rootCS.getPropertyValue(n).trim();
  }
  // also collect vars from stylesheets (cross-origin safe attempt)
  const sheetVars = {};
  const fontFaces = [];
  const keyframes = [];
  for (const sheet of document.styleSheets) {
    try {
      for (const rule of sheet.cssRules) {
        if (rule.type === CSSRule.FONT_FACE_RULE) {
          fontFaces.push({ family: rule.style.fontFamily, src: (rule.style.src || '').slice(0, 200), weight: rule.style.fontWeight });
        } else if (rule.type === CSSRule.KEYFRAMES_RULE) {
          keyframes.push(rule.name);
        } else if (rule.selectorText === ':root' || rule.selectorText === 'html' || (rule.selectorText || '').includes(':root')) {
          for (const n of rule.style) if (n.startsWith('--')) sheetVars[n] = rule.style.getPropertyValue(n).trim();
        }
      }
    } catch (e) { /* cross-origin */ }
  }
  // sample element styles
  const fonts = new Set(), colors = new Set(), bgs = new Set(), radii = new Set(), shadows = new Set(), filters = new Set();
  const els = document.querySelectorAll('body *');
  let i = 0;
  for (const el of els) {
    if (++i % 3 !== 0 || i > 1500) continue;
    const cs = getComputedStyle(el);
    if (cs.fontFamily) fonts.add(cs.fontFamily);
    if (cs.color && cs.color !== 'rgba(0, 0, 0, 0)') colors.add(cs.color);
    if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)') bgs.add(cs.backgroundColor);
    if (cs.borderRadius && cs.borderRadius !== '0px') radii.add(cs.borderRadius);
    if (cs.boxShadow && cs.boxShadow !== 'none') shadows.add(cs.boxShadow.slice(0, 160));
    if ((cs.backdropFilter && cs.backdropFilter !== 'none') || (cs.filter && cs.filter !== 'none')) filters.add((cs.backdropFilter + ' ' + cs.filter).trim().slice(0, 120));
  }
  const docFonts = [];
  try { document.fonts.forEach(f => docFonts.push({ family: f.family, weight: f.weight, style: f.style, status: f.status })); } catch (e) {}
  const scripts = Array.from(document.scripts).map(s => s.src).filter(Boolean);
  const libHints = {
    gsap: !!(window.gsap || window.ScrollTrigger) || scripts.some(s => /gsap/i.test(s)),
    three: !!window.THREE || scripts.some(s => /three(\.min)?\.js|threejs/i.test(s)),
    lenis: !!window.Lenis || scripts.some(s => /lenis/i.test(s)),
    framerMotion: !!window.__framer || scripts.some(s => /framer/i.test(s)),
    lottie: !!window.lottie || scripts.some(s => /lottie/i.test(s)),
    rive: !!window.rive || scripts.some(s => /rive/i.test(s)),
    spline: scripts.some(s => /spline/i.test(s)) || !!document.querySelector('canvas[data-spline], spline-viewer'),
    webgl: !!document.querySelector('canvas'),
    webflow: !!window.Webflow || scripts.some(s => /webflow/i.test(s)),
    locomotive: scripts.some(s => /locomotive/i.test(s)),
    barba: !!window.barba || scripts.some(s => /barba/i.test(s)),
    swiper: !!window.Swiper || scripts.some(s => /swiper/i.test(s)),
  };
  const headings = Array.from(document.querySelectorAll('h1,h2,h3')).slice(0, 12).map(h => ({ tag: h.tagName, text: (h.innerText || '').trim().slice(0, 160) }));
  const bodyCS = getComputedStyle(document.body);
  const transitions = [];
  for (const el of [document.body, document.querySelector('a'), document.querySelector('button')].filter(Boolean)) {
    const cs = getComputedStyle(el);
    if (cs.transition && cs.transition !== 'all 0s ease 0s') transitions.push({ el: el.tagName, t: cs.transition.slice(0, 200) });
  }
  const marquee = !!document.querySelector('[class*="marquee"],[class*="Marquee"],marquee');
  const ogImage = document.querySelector('meta[property="og:image"]')?.content || null;
  const extLinks = Array.from(document.querySelectorAll('a[href^="http"]')).map(a => a.href).filter(h => !h.includes(location.hostname)).slice(0, 30);
  return {
    title: document.title,
    metaDesc: document.querySelector('meta[name="description"]')?.content || '',
    url: location.href,
    h1: pick('h1'), h2: pick('h2'), body: pick('p') || pick('body'), nav: pick('nav'), button: pick('button,[class*="btn"],[class*="button"],a[class*="cta"]'),
    bodyBg: bodyCS.backgroundColor, bodyColor: bodyCS.color, bodyFont: bodyCS.fontFamily, bodyFontSize: bodyCS.fontSize,
    htmlBg: rootCS.backgroundColor,
    cssVars: { ...sheetVars, ...cssVars },
    fontFaces, docFonts,
    fontsUsed: [...fonts].slice(0, 30), colorsUsed: [...colors].slice(0, 40), bgsUsed: [...bgs].slice(0, 40),
    radiiUsed: [...radii].slice(0, 25), shadowsUsed: [...shadows].slice(0, 15), filtersUsed: [...filters].slice(0, 15),
    libHints, scripts: scripts.slice(0, 40), headings, transitions, marquee, keyframes: keyframes.slice(0, 30),
    ogImage, extLinks,
    scrollHeight: document.documentElement.scrollHeight,
    lang: document.documentElement.lang, dir: document.documentElement.dir,
  };
};

async function shot(page, file) {
  await page.screenshot({ path: file, type: 'jpeg', quality: 78 });
}

async function main() {
  const only = process.argv.slice(2);
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    locale: 'en-US',
  });
  for (const site of SITES) {
    if (only.length && !only.includes(site.slug)) continue;
    const rec = { slug: site.slug, url: site.url, status: 'ok', errors: [], shots: [] };
    const page = await ctx.newPage();
    try {
      await page.goto(site.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      try { await page.waitForLoadState('networkidle', { timeout: 12000 }); } catch {}
      await page.waitForTimeout(4500); // let fonts/intro animations settle
      const f1 = `${OUT}/${site.slug}-1.jpg`;
      await shot(page, f1); rec.shots.push(path.basename(f1));
      // dismiss common cookie banners before scrolling shots
      for (const sel of ['button:has-text("Accept")', 'button:has-text("Accept all")', 'button:has-text("Agree")', 'button:has-text("OK")', '[class*="cookie"] button']) {
        try { const b = page.locator(sel).first(); if (await b.isVisible({ timeout: 400 })) await b.click({ timeout: 800 }); } catch {}
      }
      const sh = await page.evaluate(() => document.documentElement.scrollHeight);
      if (sh > 1400) {
        await page.evaluate(() => window.scrollTo({ top: Math.min(document.documentElement.scrollHeight * 0.35, 2600), behavior: 'instant' }));
        await page.waitForTimeout(2200);
        const f2 = `${OUT}/${site.slug}-2.jpg`;
        await shot(page, f2); rec.shots.push(path.basename(f2));
      }
      if (sh > 3200) {
        await page.evaluate(() => window.scrollTo({ top: Math.min(document.documentElement.scrollHeight * 0.7, 6000), behavior: 'instant' }));
        await page.waitForTimeout(2200);
        const f3 = `${OUT}/${site.slug}-3.jpg`;
        await shot(page, f3); rec.shots.push(path.basename(f3));
      }
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      rec.data = await page.evaluate(EXTRACT);
      if (rec.data.scrollHeight < 500) { rec.status = 'partial'; rec.errors.push('page nearly empty'); }
    } catch (e) {
      rec.status = 'blocked';
      rec.errors.push(String(e).slice(0, 300));
      try { await shot(page, `${OUT}/${site.slug}-1.jpg`); rec.shots.push(`${site.slug}-1.jpg`); } catch {}
    }
    await page.close();
    fs.writeFileSync(`${RAW}/${site.slug}.json`, JSON.stringify(rec, null, 2));
    console.log(`${rec.status.padEnd(8)} ${site.slug}  shots=${rec.shots.length} ${rec.errors[0] || ''}`);
  }
  await browser.close();
}
main().catch(e => { console.error(e); process.exit(1); });
