import fs from 'node:fs';
import path from 'node:path';

// Archived copies live in public/archive/<slug>/. They are produced by the
// "Archive linked content" GitHub workflow (scripts/archive.mjs).
const ARCHIVE_DIR = path.join(process.cwd(), 'public', 'archive');

type Item = {
  slug?: string;
  wayback?: string;
  documents?: { label: string; file: string }[];
};

export type Cached = { label: string; href: string }[];

const saved = (slug: string, file: string) => fs.existsSync(path.join(ARCHIVE_DIR, slug, file));

export function cachedCopies(item: Item): Cached {
  const out: Cached = [];
  if (!item.slug) return out;
  for (const doc of item.documents ?? []) {
    if (saved(item.slug, doc.file)) out.push({ label: doc.label, href: `/archive/${item.slug}/${doc.file}` });
  }
  if (saved(item.slug, 'snapshot.pdf')) out.push({ label: 'saved copy', href: `/archive/${item.slug}/snapshot.pdf` });
  if (item.wayback) out.push({ label: 'Wayback Machine', href: item.wayback });
  return out;
}

// Where a title should point: the original while it is online; once it is
// marked `dead`, the archived copy (Wayback page, else the saved PDF).
export function linkFor(item: Item & { url: string; dead?: boolean }): string | undefined {
  if (!item.dead) return item.url;
  if (item.wayback) return item.wayback;
  if (item.slug && saved(item.slug, 'snapshot.pdf')) return `/archive/${item.slug}/snapshot.pdf`;
  return undefined;
}
