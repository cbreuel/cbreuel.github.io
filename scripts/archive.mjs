// Preserves every page linked from the site.
//
// For each item in src/data/content.json that has a `slug` and a `url`:
//   1. Make sure the Internet Archive has a copy (asks Save Page Now if not),
//      and record the snapshot URL in the item's `wayback` field.
//   2. Render that Wayback copy to public/archive/<slug>/snapshot.pdf, so a
//      copy is kept with the site itself.
// Videos (kind: "video") only get step 1: the video files are not stored.
// Items whose original is gone are marked `dead`; the site then links their
// title to the archived copy instead.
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
      // A capture of an error page won't get better by retrying.
      if (e.message.includes('is an error page')) break;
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
    const title = await page.title();
    const head = await page.evaluate(() => document.body?.innerText.slice(0, 400) ?? '');
    if (/\b(404|page not found|not found)\b/i.test(title) || /^\s*(page not found|404)\b/i.test(head)) {
      throw new Error(`archived page is an error page ("${title}")`);
    }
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

// Original documents (paper PDFs etc.): fetched directly, or from the Wayback
// Machine's raw copy ("id_") if the source refuses or is gone.
async function fetchDocument(doc, file) {
  const sources = [doc.url, `https://web.archive.org/web/2id_/${doc.url}`];
  for (const src of sources) {
    try {
      const r = await fetch(src);
      const type = r.headers.get('content-type') ?? '';
      if (!r.ok || type.includes('text/html')) throw new Error(`${r.status} ${type}`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
      return src;
    } catch (e) {
      console.log(`  document fetch failed from ${src}: ${e.message}`);
    }
  }
  return null;
}

// Marks an item `dead` when its original is gone: 404/410, or a redirect from
// a deep link to a site's front page. Never unmarks (that is a manual edit).
// Other errors (403 from bot protection, timeouts) are not taken as gone.
async function checkOnline(item) {
  if (item.dead || item.kind === 'video') return;
  try {
    const r = await fetch(item.url, { signal: AbortSignal.timeout(30000) });
    const depth = (u) => new URL(u).pathname.split('/').filter(Boolean).length;
    const toFrontPage = r.redirected && depth(item.url) >= 3 && depth(r.url) <= 2;
    if (r.status === 404 || r.status === 410 || toFrontPage) {
      item.dead = true;
      console.log(`  original is gone (${r.status}${toFrontPage ? ', redirected to ' + r.url : ''}); linking to the archive`);
    }
  } catch {}
}

const browser = await chromium.launch();
const failures = [];
for (const item of items) {
  console.log(`${item.slug}: ${item.url}`);
  await checkOnline(item);

  for (const doc of item.documents ?? []) {
    const file = path.join(OUT, item.slug, doc.file);
    if (fs.existsSync(file) && !force) continue;
    const src = await fetchDocument(doc, file);
    if (src) console.log(`  saved ${path.relative(ROOT, file)} from ${src}`);
    else failures.push(`${item.slug}/${doc.file}`);
  }

  const file = path.join(OUT, item.slug, 'snapshot.pdf');
  const needPdf = item.kind !== 'video' && (force || !fs.existsSync(file));
  if (item.wayback && !needPdf) continue;

  // Candidate snapshots: the one already recorded, else the closest capture of
  // the URL or of one of `altUrls` (where the same page has also lived, e.g.
  // before a publication moved). A capture of an error page is skipped.
  const known = item.wayback?.match(/\/web\/(\d{14})\/(.+)$/);
  const candidates = known ? [{ ts: known[1], url: known[2] }] : [];
  // Recorded snapshots are not re-requested; otherwise one fresh capture at most.
  let requestedCapture = Boolean(known);
  if (!known) {
    for (const u of [item.url, ...(item.altUrls ?? [])]) {
      const ts = await closestSnapshot(u);
      if (ts) candidates.push({ ts, url: u });
      await sleep(1500);
    }
    if (!candidates.length) {
      requestedCapture = true;
      const ts = await savePageNow(item.url);
      if (ts) candidates.push({ ts, url: item.url });
    }
  }

  let done = false;
  for (let i = 0; i < candidates.length || (!done && !requestedCapture); i++) {
    if (i >= candidates.length) {
      // Every existing capture was unusable (e.g. of an old address that now
      // shows "not found"): ask for a fresh capture of the current address.
      requestedCapture = true;
      const ts = await savePageNow(item.url);
      if (!ts || candidates.some((c) => c.ts === ts && c.url === item.url)) break;
      candidates.push({ ts, url: item.url });
    }
    const c = candidates[i];
    if (needPdf) {
      try {
        await renderPdf(browser, c.ts, c.url, file);
        console.log(`  saved ${path.relative(ROOT, file)} (snapshot ${c.ts} of ${c.url})`);
      } catch (e) {
        console.log(`  render failed: ${e.message}`);
        continue;
      }
    }
    item.wayback = `https://web.archive.org/web/${c.ts}/${c.url}`;
    done = true;
    break;
  }
  if (!done) {
    console.log(candidates.length ? '  no usable snapshot' : '  no Wayback snapshot available');
    failures.push(item.slug);
  }
}
await browser.close();

fs.writeFileSync(DATA, JSON.stringify(data, null, 2) + '\n');
if (failures.length) console.log(`\nNot archived this run: ${failures.join(', ')}`);
