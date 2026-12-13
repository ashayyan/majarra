// P5-F3: checks the static landing page in site/ (no build step, no dependencies).
// Usage: node .github/scripts/check-site.mjs [siteDir]   (default: site)
// Fails when the Arabic and English pages drift apart, when anything would load from another site,
// when a link points somewhere unexpected, or when a basic accessibility rule is broken.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const root = resolve(process.argv[2] ?? 'site');
const pages = [
  { file: 'index.html', lang: 'ar', dir: 'rtl' },
  { file: 'en/index.html', lang: 'en', dir: 'ltr' },
];
const REQUIRED_SECTIONS = ['what', 'dots-duet', 'free', 'numbers', 'teams', 'download'];
// The only other site a page may link to (never load from): the project on GitHub.
const ALLOWED_EXTERNAL = /^https:\/\/github\.com\/ashayyan\/majarra(\/[\w./-]*)?$/;

const problems = [];
const fail = (where, what) => problems.push(`${where}: ${what}`);

const attrs = (tag) => {
  const out = {};
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)) out[m[1].toLowerCase()] = m[2];
  return out;
};
const tags = (html, name) => [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'gi'))].map((m) => m[0]);

function resolveLocal(fromFile, ref) {
  const path = ref.split('#')[0].split('?')[0];
  if (path === '') return fromFile;
  let target = resolve(dirname(fromFile), path);
  if (path.endsWith('/') || (existsSync(target) && statSync(target).isDirectory())) target = join(target, 'index.html');
  return target;
}

function checkRefs(where, fromFile, html, refs) {
  for (const ref of refs) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(ref) || ref.startsWith('//')) {
      if (!ALLOWED_EXTERNAL.test(ref)) fail(where, `link to another site not allowed: ${ref}`);
      continue;
    }
    if (ref.startsWith('#')) {
      const id = ref.slice(1);
      if (id && !new RegExp(`\\bid="${id}"`).test(html)) fail(where, `in-page link to a missing id: ${ref}`);
      continue;
    }
    const target = resolveLocal(fromFile, ref);
    if (!target.startsWith(root)) fail(where, `link leaves the site folder: ${ref}`);
    else if (!existsSync(target)) fail(where, `link to a missing file: ${ref}`);
  }
}

const idLists = [];
for (const page of pages) {
  const file = join(root, page.file);
  if (!existsSync(file)) {
    fail(page.file, 'missing');
    continue;
  }
  const html = readFileSync(file, 'utf8');
  const htmlTag = attrs(tags(html, 'html')[0] ?? '');
  if (htmlTag.lang !== page.lang) fail(page.file, `html lang should be "${page.lang}", is "${htmlTag.lang}"`);
  if (htmlTag.dir !== page.dir) fail(page.file, `html dir should be "${page.dir}", is "${htmlTag.dir}"`);
  if (!/<title>[^<]+<\/title>/.test(html)) fail(page.file, 'no title');
  if (!/<meta name="description" content="[^"]+">/.test(html)) fail(page.file, 'no meta description');

  // Nothing runs and nothing loads from elsewhere: no scripts, frames or embeds at all.
  for (const name of ['script', 'iframe', 'object', 'embed']) {
    if (tags(html, name).length) fail(page.file, `<${name}> is not allowed on the landing page`);
  }
  if (/\sstyle\s*=/.test(html)) fail(page.file, 'inline style attributes are not allowed (keep styles in site.css)');
  if (/<style\b/i.test(html)) fail(page.file, '<style> blocks are not allowed (keep styles in site.css)');

  const refs = [];
  for (const t of [...tags(html, 'a'), ...tags(html, 'link')]) {
    const a = attrs(t);
    if (a.href !== undefined) refs.push(a.href);
  }
  for (const t of [...tags(html, 'img'), ...tags(html, 'source')]) {
    const a = attrs(t);
    if (a.src !== undefined) refs.push(a.src);
    if (a.srcset !== undefined) refs.push(...a.srcset.split(',').map((s) => s.trim().split(/\s+/)[0]));
  }
  for (const t of tags(html, 'link')) {
    const a = attrs(t);
    if (/^(https?:)?\/\//i.test(a.href ?? '')) fail(page.file, `<link> must not load from another site: ${a.href}`);
  }
  checkRefs(page.file, file, html, refs);

  for (const t of tags(html, 'img')) {
    if (!/\salt="/.test(t)) fail(page.file, `<img> without alt: ${t}`);
    const a = attrs(t);
    if (!a.width || !a.height) fail(page.file, `<img> without width and height: ${t}`);
  }
  for (const t of tags(html, 'a')) {
    const a = attrs(t);
    if (a.target === '_blank') fail(page.file, 'links open in the same tab (no target="_blank")');
  }

  const headings = [...html.matchAll(/<h([1-6])\b/g)].map((m) => Number(m[1]));
  if (headings.filter((h) => h === 1).length !== 1) fail(page.file, 'needs exactly one <h1>');
  if (headings[0] !== 1) fail(page.file, 'the first heading must be <h1>');
  for (let i = 1; i < headings.length; i++) {
    if (headings[i] > headings[i - 1] + 1) fail(page.file, `heading level jumps from h${headings[i - 1]} to h${headings[i]}`);
  }
  if (!/<main\b/.test(html)) fail(page.file, 'no <main>');

  const sections = tags(html, 'section').map((t) => attrs(t).id);
  for (const id of REQUIRED_SECTIONS) if (!sections.includes(id)) fail(page.file, `missing section #${id}`);
  for (const t of tags(html, 'section')) {
    const a = attrs(t);
    if (!a['aria-labelledby'] || !new RegExp(`\\bid="${a['aria-labelledby']}"`).test(html)) {
      fail(page.file, `section #${a.id} needs aria-labelledby pointing at its heading`);
    }
  }

  const alternates = tags(html, 'link').map(attrs).filter((a) => a.rel === 'alternate').map((a) => a.hreflang).sort();
  if (alternates.join(',') !== 'ar,en') fail(page.file, 'needs <link rel="alternate"> for both ar and en');

  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupes.length) fail(page.file, `duplicate ids: ${[...new Set(dupes)].join(', ')}`);
  idLists.push({ file: page.file, ids, sections });
}

if (idLists.length === 2) {
  const [ar, en] = idLists;
  if (ar.sections.join(',') !== en.sections.join(',')) {
    fail('both pages', `sections differ: ar [${ar.sections}] vs en [${en.sections}]`);
  }
  if (ar.ids.join(',') !== en.ids.join(',')) {
    fail('both pages', `ids differ: ar [${ar.ids}] vs en [${en.ids}]`);
  }
}

// Stylesheets: nothing from another site, every local url() present.
const cssFile = join(root, 'assets/site.css');
if (existsSync(cssFile)) {
  const css = readFileSync(cssFile, 'utf8');
  if (/@import\b/.test(css)) fail('assets/site.css', '@import is not allowed');
  for (const m of css.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) {
    const ref = m[2];
    if (ref.startsWith('data:')) continue;
    if (/^(https?:)?\/\//i.test(ref)) fail('assets/site.css', `loads from another site: ${ref}`);
    else if (!existsSync(resolve(dirname(cssFile), ref))) fail('assets/site.css', `missing file: ${ref}`);
  }
} else {
  fail('assets/site.css', 'missing');
}

// Self-hosted fonts ship with their licence.
for (const licence of ['OFL-IBMPlexSansArabic.txt', 'OFL-ReadexPro.txt', 'OFL-PixelifySans.txt']) {
  if (!existsSync(join(root, 'fonts', licence))) fail('fonts', `missing ${licence}`);
}

if (problems.length) {
  console.error(`Landing page check failed (${problems.length}):`);
  for (const p of problems) console.error(`- ${p}`);
  process.exit(1);
}
console.log(`Landing page check passed: ${pages.length} pages, sections ${REQUIRED_SECTIONS.join(', ')}.`);
