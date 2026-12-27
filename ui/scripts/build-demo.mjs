/** Produce a copyable, file:// compatible demo. No backend, CDN, or env file. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, transform } from 'esbuild';
import postcss from 'postcss';
import autoprefixer from 'autoprefixer';
import tailwindcss from 'tailwindcss';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(root, '../output/Aide-demo.html');
const published = resolve(root, '../demo/Aide-demo.html');
const load = async name => (await readFile(join(root, name), 'utf8')).replace(/\r\n?/g, '\n');
const logo = 'data:image/svg+xml;base64,' + Buffer.from(await load('public/ai-assistant.svg')).toString('base64');
const config = {
  absWorkingDir: root, bundle: true, write: false, minify: true, platform: 'browser',
  format: 'iife', target: 'es2022', charset: 'utf8', legalComments: 'inline', metafile: true,
};
const worker = await build({ ...config, entryPoints: ['src/studio/search.worker.ts'] });
const page = await build({
  ...config, entryPoints: ['src/standalone.tsx'], jsx: 'automatic',
  define: {
    'process.env.NODE_ENV': '"production"', 'import.meta.url': 'location.href', 'import.meta.env.DEV': 'false',
    __AIDE_INLINE_WORKER__: JSON.stringify(worker.outputFiles[0].text),
    __AIDE_INLINE_LOGO__: JSON.stringify(logo),
  },
});
for (const result of [worker, page]) {
  assert.equal(result.outputFiles.length, 1, 'Unexpected external asset');
  for (const path of Object.keys(result.metafile.inputs)) {
    assert.doesNotMatch(path.replaceAll('\\', '/'),
      /^src\/(services\/|store\/|pages\/|studio\/account\.|lib\/websocket\.|components\/health-record-dialogs\.)|node_modules\/(axios|pdfjs-dist)\//,
      'Private code must not be included in the portfolio file: ' + path);
  }
}
const styles = (await Promise.all(['src/index.css', 'src/studio/studio.css'].map(load))).join('\n');
const expanded = await postcss([tailwindcss(join(root, 'tailwind.config.js')), autoprefixer])
  .process(styles, { from: join(root, 'src/index.css') });
const { code: css } = await transform(expanded.css, { loader: 'css', charset: 'utf8', minify: true });
assert.doesNotMatch(css, /@import|url\((?!["']?data:)/i, 'Styles must be self-contained');
const script = page.outputFiles[0].text.replace(/\r\n?/g, '\n').replace(/<\/script/gi, '<\\/script');
const digest = createHash('sha256').update(script).digest('base64');
const policy = `default-src 'none'; script-src 'sha256-${digest}'; img-src data:; style-src 'unsafe-inline'; worker-src blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'`;
const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<title>Aide · 个人健康档案 · 离线示例</title>
<link rel="icon" href="${logo}">
<style>${css}</style>
</head>
<body>
<div id="root"></div>
<noscript>请在支持 JavaScript 的现代浏览器中打开离线示例。</noscript>
<script>${script}</script>
</body>
</html>
`;
await mkdir(dirname(output), { recursive: true });
await writeFile(output, html, 'utf8');
if (process.argv.includes('--update-snapshot')) {
  await mkdir(dirname(published), { recursive: true });
  await writeFile(published, html, 'utf8');
}
if (process.argv.includes('--check-snapshot')) {
  const snapshot = await readFile(published, 'utf8');
  if (snapshot !== html) throw new Error('Stale demo snapshot. Run npm run update:demo and commit demo/Aide-demo.html.');
  console.log('The downloadable demo matches this source build.');
}
console.log('Created ' + output + ' (' + Math.ceil(Buffer.byteLength(html) / 1024) + ' KiB)');
console.log('SHA-256 ' + createHash('sha256').update(html).digest('hex'));
