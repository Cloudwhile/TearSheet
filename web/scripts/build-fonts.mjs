import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { fontSplit } from 'cn-font-split';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '../public/fonts/lxgw-wenkai');
const cacheDir = path.join(os.tmpdir(), 'tearsheet-font-cache');
const cachedFontPath = path.join(cacheDir, 'LXGWWenKaiLite-Regular.ttf');

const FONT_URLS = [
  'https://cdn.jsdelivr.net/gh/lxgw/LxgwWenKai-Lite@v1.500/fonts/TTF/LXGWWenKaiLite-Regular.ttf',
  'https://fastly.jsdelivr.net/gh/lxgw/LxgwWenKai-Lite@v1.500/fonts/TTF/LXGWWenKaiLite-Regular.ttf',
  'https://raw.githubusercontent.com/lxgw/LxgwWenKai-Lite/main/fonts/TTF/LXGWWenKaiLite-Regular.ttf',
];

async function ensureFontBuffer() {
  await fs.mkdir(cacheDir, { recursive: true });
  try {
    const stat = await fs.stat(cachedFontPath);
    if (stat.size > 500_000) {
      console.log(`[fonts] Using cached LxgwWenKai TTF (${(stat.size / 1024 / 1024).toFixed(2)} MB)`);
      return await fs.readFile(cachedFontPath);
    }
  } catch {
    // download below
  }

  for (const url of FONT_URLS) {
    try {
      console.log(`[fonts] Downloading LxgwWenKai from ${url} ...`);
      const res = await fetch(url, { signal: AbortSignal.timeout(45_000) });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength > 500_000) {
        await fs.writeFile(cachedFontPath, buf);
        console.log(`[fonts] Downloaded ${(buf.byteLength / 1024 / 1024).toFixed(2)} MB`);
        return buf;
      }
    } catch (err) {
      console.warn(`[fonts] Mirror failed (${url}):`, err?.message || err);
    }
  }
  throw new Error('All LxgwWenKai font download mirrors failed');
}

async function main() {
  await fs.mkdir(outDir, { recursive: true });
  const inputBuffer = await ensureFontBuffer();

  console.log('[fonts] Running cn-font-split to generate WOFF2 unicode-range slices...');
  await fontSplit({
    input: new Uint8Array(inputBuffer),
    outDir,
    cssFileName: 'result.css',
    targetType: 'woff2',
    chunkSize: 70 * 1024,
    testHtml: false,
    reporter: false,
    css: {
      fontFamily: 'LXGW WenKai',
      fontWeight: '400',
      fontStyle: 'normal',
      fontDisplay: 'swap',
      localFamily: ['LXGW WenKai', 'LXGW WenKai Lite', '霞鹜文楷'],
    },
  });

  const files = await fs.readdir(outDir);
  const woff2Count = files.filter((f) => f.endsWith('.woff2')).length;
  console.log(`[fonts] Success! Generated ${woff2Count} WOFF2 slices + result.css in ${outDir}`);
}

main().catch((err) => {
  console.error('[fonts] Warning: font split failed, keeping fallback result.css:', err.message);
  process.exit(1);
});
