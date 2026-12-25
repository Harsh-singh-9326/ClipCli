import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const assetsDir = path.resolve('dist/client/assets');
if (!fs.existsSync(assetsDir)) {
  console.error('dist/client/assets not found. Run `npm run build:client` first.');
  process.exit(1);
}

const files = fs.readdirSync(assetsDir).sort();
let totalJsRaw = 0;
let totalJsGzip = 0;
let totalCssRaw = 0;
let totalCssGzip = 0;

console.log('\nClipCLI Client Bundle Report:');
for (const file of files) {
  const full = path.join(assetsDir, file);
  const content = fs.readFileSync(full);
  const gz = zlib.gzipSync(content, { level: 9 });
  console.log(
    `  ${file.padEnd(36)} raw=${(content.length / 1024).toFixed(2)} KB  gzip=${(gz.length / 1024).toFixed(2)} KB`,
  );
  if (file.endsWith('.js')) {
    totalJsRaw += content.length;
    totalJsGzip += gz.length;
  } else if (file.endsWith('.css')) {
    totalCssRaw += content.length;
    totalCssGzip += gz.length;
  }
}

console.log(
  `\nTotals: JS=${(totalJsRaw / 1024).toFixed(2)} KB raw (${(totalJsGzip / 1024).toFixed(2)} KB gzip), CSS=${(totalCssRaw / 1024).toFixed(2)} KB raw (${(totalCssGzip / 1024).toFixed(2)} KB gzip)\n`,
);

if (totalJsGzip > 120 * 1024) {
  console.error('Bundle budget exceeded: total gzipped JS > 120 KB');
  process.exit(1);
}
