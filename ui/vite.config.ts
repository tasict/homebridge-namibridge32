// Builds the settings page (Preact + TypeScript) into ONE file,
// homebridge-ui/public/index.html: a fragment with the script and the styles
// inside it. The Homebridge UI puts that fragment into the body of a page of
// its own, in an iframe, and its Content-Security-Policy lets nothing in from
// other hosts.
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { defineConfig, type Plugin } from 'vite';

const uiDir = fileURLToPath(new URL('.', import.meta.url));
const outDir = fileURLToPath(new URL('../homebridge-ui/public', import.meta.url));

/** The page may not be heavier than this, gzipped. */
const BUDGET = 60 * 1024;

function inlineFragment(): Plugin {
  return {
    name: 'namibridge32-inline-fragment',
    // after Vite has written out the styles
    enforce: 'post',
    generateBundle(_options, bundle) {
      let js = '';
      let css = '';
      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type === 'chunk') {
          js += output.code;
        } else if (fileName.endsWith('.css')) {
          css += String(output.source);
        }
        delete bundle[fileName];
      }
      // `</script` in a string would end the element early
      const safeJs = js.replace(/<\/script/gi, '<\\/script');
      const fragment = [
        '<!-- The settings page of homebridge-namibridge32, made by `npm run build:ui`. Change ui/src instead. -->',
        '<style>',
        css.trim(),
        '</style>',
        '<div id="nb32"></div>',
        '<script type="module">',
        safeJs.trim(),
        '</script>',
        '',
      ].join('\n');

      if (/<\/script/i.test(safeJs) || /<\/style/i.test(css)) {
        this.error('The page would end its own <script> or <style> early.');
      }
      // The made-up home of ui/dev lives at these addresses.
      if (fragment.includes('192.0.2.')) {
        this.error('Something of ui/dev got into the page.');
      }
      const size = gzipSync(fragment).length;
      if (size > BUDGET) {
        this.error(`The page is ${size} bytes gzipped, more than the ${BUDGET} it may be.`);
      }
      this.info(`index.html: ${Buffer.byteLength(fragment)} bytes, ${size} gzipped (${Math.round((size / BUDGET) * 100)} % of what it may be)`);
      this.emitFile({ type: 'asset', fileName: 'index.html', source: fragment });
    },
  };
}

export default defineConfig({
  root: uiDir,
  oxc: {
    jsx: {
      runtime: 'automatic',
      importSource: 'preact',
    },
  },
  server: {
    host: '127.0.0.1',
    strictPort: true,
  },
  build: {
    outDir,
    emptyOutDir: true,
    target: 'es2020',
    sourcemap: false,
    cssCodeSplit: false,
    rolldownOptions: {
      input: fileURLToPath(new URL('./src/main.tsx', import.meta.url)),
      output: {
        entryFileNames: 'bundle.js',
        assetFileNames: 'bundle[extname]',
      },
    },
  },
  plugins: [inlineFragment()],
});
