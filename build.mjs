import * as esbuild from 'esbuild';
import { cpSync, mkdirSync, existsSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

// Builds the Safari Web Extension into dist/. The macOS app that carries it
// (safari/) references these files; `npm run package` builds that too.

const __dirname = dirname(fileURLToPath(import.meta.url));
const isWatch = process.argv.includes('--watch');
const outDir = 'dist';

// Every entry is a classic script: content scripts can't be modules, and
// Safari's packager rejects a module-typed background worker.
const entries = {
  'content.js': 'src/content/content.ts',
  'injector.js': 'src/content/injector.ts',
  'background.js': 'src/background/background.ts',
  'popup.js': 'src/popup/popup.ts',
  'print.js': 'src/print/print.ts',
};

const statics = ['src/manifest.json', 'src/popup/popup.html', 'src/print/print.html'];
// popup.css is the structure, plume.css the look; the popup loads them as one file.
const popupStyles = ['src/popup/popup.css', 'src/popup/plume.css'];

function copyStatics() {
  for (const file of statics) cpSync(resolve(__dirname, file), resolve(__dirname, outDir, file.split('/').pop()));
  writeFileSync(
    resolve(__dirname, outDir, 'popup.css'),
    popupStyles.map((file) => readFileSync(resolve(__dirname, file), 'utf8')).join('\n')
  );
  for (const dir of ['icons', '_locales']) {
    const from = resolve(__dirname, 'src', dir);
    if (existsSync(from)) cpSync(from, resolve(__dirname, outDir, dir), { recursive: true });
  }
}

async function build() {
  rmSync(resolve(__dirname, outDir), { recursive: true, force: true });
  mkdirSync(resolve(__dirname, outDir), { recursive: true });

  const options = {
    entryPoints: Object.entries(entries).map(([out, src]) => ({ in: resolve(__dirname, src), out: out.replace(/\.js$/, '') })),
    outdir: resolve(__dirname, outDir),
    bundle: true,
    format: 'iife',
    minify: !isWatch,
    sourcemap: isWatch ? 'inline' : false,
    target: 'safari17',
    logLevel: 'info',
  };

  if (isWatch) {
    const ctx = await esbuild.context(options);
    await ctx.rebuild();
    copyStatics();
    await ctx.watch();
    console.log(`Watching. Output in ${outDir}/ (static files are copied once, at start).`);
    return;
  }

  await esbuild.build(options);
  copyStatics();
  console.log(`Build complete: ${outDir}/`);
}

build().catch((err) => {
  console.error('Build failed:', err);
  process.exit(1);
});
