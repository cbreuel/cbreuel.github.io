// Preserves every page linked from the site.
//
// For each item in src/data/content.json that has a `slug` and a `url`:
//   1. Make sure the Internet Archive has a copy (asks Save Page Now if not),
//      and record the snapshot URL in the item's `wayback` field.
//   2. Render that Wayback copy to public/archive/<slug>/snapshot.pdf, so a
//      copy is kept with the site itself.
// Videos (kind: "video") only get step 1: the video files are not stored.
//
// Run on GitHub Actions (see .github/workflows/archive.yml), or locally:
//   npm i --no-save playwright && npx playwright install chromium
//   node scripts/archive.mjs [--force] [slug ...]

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DATA = path.join(ROOT, 'src/data/content.json');
const OUT = path.join(ROOT, 'public/archive');

const args = process.argv.slice(2);
const force = args.includes('--force');
const only = args.filter((a) => !a.startsWith('--'));

const data = JSON.parse(fs.readFileSync(DATA, 'utf8'));
const items = [
  ...data.articles,
  ...data.talks,
  ...data.projects.flatMap((p) => p.links),
  ...data.academic,
  ...data.patents,
].filter((i) => i.slug && i.url && (!only.length || only.includes(i.slug)));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function closestSnapshot(url) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch('https://archive.org/wayback/available?url=' + encodeURIComponent(url));
      const c = (await r.json())?.archived_snapshots?.closest;
      if (c?.available && String(c.status).startsWith('2')) return c.timestamp;
      return null;
    } catch {
      await sleep(5000);
    }
  }
  return null;
}

async function savePageNow(url) {
  try {
    // With Internet Archive keys (archive.org/account/s3.php) the authenticated
    // Save Page Now API is used; otherwise the anonymous endpoint.
    const { IA_ACCESS_KEY: key, IA_SECRET_KEY: secret } = process.env;
    const r = key && secret
      ? await fetch('https://web.archive.org/save', {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            Authorization: `LOW ${key}:${secret}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({ url }),
        })
      : await fetch('https://web.archive.org/save/' + url, { redirect: 'manual' });
    console.log(`  save requested (${r.status})`);
  } catch (e) {
    console.log(`  save request failed: ${e.message}`);
  }
  // Captures take a while to show up in the availability API.
  for (let i = 0; i < 6; i++) {
    await sleep(20000);
    const ts = await closestSnapshot(url);
    if (ts) return ts;
  }
  return null;
}

async function renderPdf(browser, ts, url, file) {
  // "if_" serves the archived page without the Wayback toolbar; some pages only
  // render in the normal view, so fall back to it.
  const views = [`https://web.archive.org/web/${ts}if_/${url}`, `https://web.archive.org/web/${ts}/${url}`];
  let lastError;
  for (const view of [...views, ...views]) {
    try {
      return await renderOnce(browser, view, file);
    } catch (e) {
      lastError = e;
      console.log(`  attempt failed (${view.includes('if_/') ? 'clean' : 'toolbar'} view): ${e.message.split('\n')[0]}`);
      await sleep(10000);
    }
  }
  throw lastError;
}

async function renderOnce(browser, view, file) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 1600 } });
  try {
    await page.goto(view, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForLoadState('load', { timeout: 60000 }).catch(() => {});
    for (let i = 0; i < 40; i++) {
      await page.mouse.wheel(0, 800);
      await page.waitForTimeout(150);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(3000);
    // Count text in same-origin frames too (the toolbar view wraps the page in one).
    const text = Math.max(
      ...(await Promise.all(
        page.frames().map((f) => f.evaluate(() => document.body?.innerText.length ?? 0).catch(() => 0)),
      )),
    );
    if (text < 300) throw new Error(`archived page looks empty (${text} chars)`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await page.emulateMedia({ media: 'screen' });
    await page.pdf({
      path: file,
      format: 'A4',
      printBackground: true,
      margin: { top: '10mm', bottom: '10mm', left: '8mm', right: '8mm' },
    });
    return true;
  } finally {
    await page.close();
  }
}

const browser = await chromium.launch();
const failures = [];
for (const item of items) {
  console.log(`${item.slug}: ${item.url}`);
  // The snapshot may be of the original URL or of one of `altUrls` (places
  // the same page has lived, e.g. after a publication moved domains).
  let ts = null, snapUrl = item.url;
  const known = item.wayback?.match(/\/web\/(\d{14})\/(.+)$/);
  if (known) [, ts, snapUrl] = known;
  for (const u of known ? [] : [item.url, ...(item.altUrls ?? [])]) {
    ts = await closestSnapshot(u);
    if (ts) { snapUrl = u; break; }
    await sleep(1500);
  }
  if (!ts) ts = await savePageNow(item.url);
  if (!ts) {
    console.log('  no Wayback snapshot available');
    failures.push(item.slug);
    continue;
  }
  item.wayback = `https://web.archive.org/web/${ts}/${snapUrl}`;
  if (item.kind === 'video') continue;

  const file = path.join(OUT, item.slug, 'snapshot.pdf');
  if (fs.existsSync(file) && !force) {
    console.log('  snapshot already saved');
    continue;
  }
  try {
    await renderPdf(browser, ts, snapUrl, file);
    console.log(`  saved ${path.relative(ROOT, file)}`);
  } catch (e) {
    console.log(`  render failed: ${e.message}`);
    failures.push(item.slug);
  }
}
await browser.close();

fs.writeFileSync(DATA, JSON.stringify(data, null, 2) + '\n');
if (failures.length) console.log(`\nNot archived this run: ${failures.join(', ')}`);
