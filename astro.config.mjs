// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

// When the custom domain is switched over (see README), change `site` to
// 'https://cristiano.breuel.com.br' and add public/CNAME.
export default defineConfig({
  site: 'https://cbreuel.github.io',
  integrations: [sitemap()],
});
