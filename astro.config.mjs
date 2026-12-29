import membershipHeaders from './membership/build-headers.mjs';
import newsletterHeaders from './newsletter/build-headers.mjs';
import { defineConfig } from 'astro/config';
export default defineConfig({integrations:[membershipHeaders(), newsletterHeaders()], output: 'static', site: 'https://bigsoxstudios.com' });
