// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://cristiano.breuel.com.br',
  integrations: [sitemap()],
});
