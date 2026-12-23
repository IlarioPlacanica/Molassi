import { defineConfig } from 'vite';

export default defineConfig({
  base: './',   // relative URLs: the site also works from a sub-folder
  build: { target: 'es2022' },
});
