import fs from 'node:fs';
import path from 'node:path';

// Archived copies live in public/archive/<slug>/. They are produced by the
// "Archive linked content" GitHub workflow (scripts/archive.mjs) or added by hand.
const ARCHIVE_DIR = path.join(process.cwd(), 'public', 'archive');

export type Cached = { label: string; href: string }[];

export function cachedCopies(item: { slug?: string; pdf?: string; wayback?: string }): Cached {
  const out: Cached = [];
  if (item.pdf) out.push({ label: 'PDF', href: item.pdf });
  if (item.slug) {
    const snap = path.join(ARCHIVE_DIR, item.slug, 'snapshot.pdf');
    if (fs.existsSync(snap)) out.push({ label: 'saved copy', href: `/archive/${item.slug}/snapshot.pdf` });
  }
  if (item.wayback) out.push({ label: 'Wayback Machine', href: item.wayback });
  return out;
}
