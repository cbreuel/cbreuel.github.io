# cristiano.breuel.com.br

Personal page of Cristiano Breuel, migrated from Google Sites to GitHub Pages.
Built with [Astro](https://astro.build) as a plain static page: no client-side JavaScript,
no embeds, nothing loaded dynamically.

## Editing content

All content lives in **`src/data/content.json`**: articles, talks, projects, papers and patents.
Add or change an entry there and push to `main`; the page is rebuilt and deployed automatically.

Each linkable entry has:

| field     | meaning                                                                 |
| --------- | ----------------------------------------------------------------------- |
| `slug`    | short id, also the folder name of its archived copy                      |
| `url`     | the original link                                                       |
| `wayback` | Internet Archive snapshot (filled in automatically by the archive job)  |
| `lang`    | `pt-BR` for Portuguese content                                          |
| `dead`    | `true` when the original is offline, so the page says so                |
| `altUrls` | other addresses of the same page, tried when looking for a snapshot     |
| `documents` | original files to keep a copy of, e.g. a paper PDF                    |

## Permanent copies of linked content

Every linked page is preserved two ways, and the page links to both:

1. **Wayback Machine**: the archive job makes sure web.archive.org has a snapshot,
   asking it to capture the page when it has none.
2. **Saved copy**: a PDF of that snapshot, committed to `public/archive/<slug>/snapshot.pdf`,
   so it is served by this site and kept in git history.

The job is `.github/workflows/archive.yml` (script: `scripts/archive.mjs`). It runs whenever
`content.json` changes, once a month to retry anything that failed, and on demand from the
repository's **Actions** tab ("Archive linked content", "Run workflow"). If the Wayback
Machine refuses anonymous capture requests, add Internet Archive keys
(from https://archive.org/account/s3.php) as repository secrets `IA_ACCESS_KEY` and
`IA_SECRET_KEY`. Videos are linked
to their Wayback record only; the video files themselves are not stored.

Other preserved files:

- Full texts of the JOT 2008 paper and the USP dissertation (`documents` entries in
  `content.json`, downloaded by the same job).
- `public/archive/google-sites/`: screenshot and HTML of the old Google Sites page.
- `public/img/`: images from the old site (portrait, talk thumbnails, Época Negócios clipping).

All of these are listed at `/archive/`.

## Local development

```sh
npm install
npm run dev      # http://localhost:4321
npm run build    # output in dist/
```

## Moving the domain from Google Sites

The site is currently published at https://cbreuel.github.io. To serve it at
`cristiano.breuel.com.br`:

1. In the Google Sites settings, remove the custom domain from the old site.
2. At the DNS provider for `breuel.com.br`, point `cristiano` to GitHub:
   a `CNAME` record `cristiano` → `cbreuel.github.io.` (replacing the Google one, usually
   `ghs.googlehosted.com`).
3. Add a file `public/CNAME` containing `cristiano.breuel.com.br`, and set `site` in
   `astro.config.mjs` to `https://cristiano.breuel.com.br`. Push to `main`.
4. In GitHub, under repository **Settings → Pages**, check the custom domain and tick
   **Enforce HTTPS** once the certificate has been issued.

Do step 3 only after step 2: with a `CNAME` file in place, cbreuel.github.io redirects to the
custom domain, which would still show the old site until DNS changes.
