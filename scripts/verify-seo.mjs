import fs from 'node:fs';
import path from 'node:path';

const DIST_DIR = path.resolve('dist/client');
const errors = [];

function assert(cond, msg) {
  if (!cond) errors.push(msg);
}

// 1. Validate sitemap.xml
const sitemapPath = path.join(DIST_DIR, 'sitemap.xml');
assert(fs.existsSync(sitemapPath), 'dist/client/sitemap.xml missing');
const sitemapXml = fs.readFileSync(sitemapPath, 'utf8');
const locs = [...sitemapXml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
assert(locs.length === 12, `Expected 12 URLs in sitemap.xml, found ${locs.length}`);

for (const loc of locs) {
  assert(!loc.includes('/i/') && !loc.includes('/api/'), `Private URL leaked into sitemap: ${loc}`);
  const pathname = new URL(loc).pathname;
  const htmlFile =
    pathname === '/'
      ? path.join(DIST_DIR, 'index.html')
      : path.join(DIST_DIR, `${pathname.slice(1)}.html`);
  assert(fs.existsSync(htmlFile), `Sitemap URL ${loc} missing built file ${htmlFile}`);
}

// 2. Validate every HTML page (index.html + 11 pre-rendered guides)
const htmlFiles = fs
  .readdirSync(DIST_DIR)
  .filter((f) => f.endsWith('.html') && !f.startsWith('google'));

assert(htmlFiles.length === 12, `Expected 12 public HTML pages, found ${htmlFiles.length}`);

const seenTitles = new Set();
const seenDescs = new Set();

for (const file of htmlFiles) {
  const html = fs.readFileSync(path.join(DIST_DIR, file), 'utf8');

  const h1Count = (html.match(/<h1[\s>]/gi) || []).length;
  assert(h1Count === 1, `${file}: expected exactly 1 <h1>, found ${h1Count}`);

  const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
  assert(Boolean(titleMatch), `${file}: missing <title>`);
  if (titleMatch) {
    const title = titleMatch[1].trim();
    assert(!seenTitles.has(title), `${file}: duplicate title "${title}"`);
    seenTitles.add(title);
  }

  const descMatch = html.match(/<meta\s+name="description"\s+content="([^"]+)"/i);
  assert(Boolean(descMatch), `${file}: missing meta description`);
  if (descMatch) {
    const desc = descMatch[1].trim();
    assert(!seenDescs.has(desc), `${file}: duplicate meta description`);
    seenDescs.add(desc);
  }

  assert(/<link\s+rel="canonical"\s+href="https:\/\/clipcli\.pages\.dev\//i.test(html), `${file}: missing absolute canonical`);
  assert(/<meta\s+name="google-site-verification"\s+content="0jrNEMBTr_QRcVkt_KD31XevSlpPlSrkOWGm0eAsbhA"/i.test(html), `${file}: missing GSC verification meta`);
  assert(/<meta\s+property="og:image"\s+content="https:\/\/clipcli\.pages\.dev\/og-image\.png"/i.test(html), `${file}: missing absolute og:image`);
  assert(/<meta\s+name="twitter:card"\s+content="summary_large_image"/i.test(html), `${file}: missing twitter:card`);
  assert(/<meta\s+name="twitter:image"\s+content="https:\/\/clipcli\.pages\.dev\/og-image\.png"/i.test(html), `${file}: missing twitter:image`);
  assert(/<meta\s+name="twitter:image:alt"/i.test(html), `${file}: missing twitter:image:alt`);

  const jsonLdBlocks = [...html.matchAll(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/gi)];
  assert(jsonLdBlocks.length >= 1, `${file}: missing JSON-LD`);
  for (const [, raw] of jsonLdBlocks) {
    try {
      const parsed = JSON.parse(raw);
      assert(parsed['@context'] === 'https://schema.org', `${file}: JSON-LD missing schema.org @context`);
    } catch (e) {
      errors.push(`${file}: invalid JSON-LD (${e.message})`);
    }
  }
}

// 3. Validate robots.txt, _headers, sw.js
const robots = fs.readFileSync(path.join(DIST_DIR, 'robots.txt'), 'utf8');
assert(robots.includes('Disallow: /i/'), 'robots.txt missing Disallow: /i/');
assert(robots.includes('Disallow: /api/'), 'robots.txt missing Disallow: /api/');
assert(robots.includes('Sitemap: https://clipcli.pages.dev/sitemap.xml'), 'robots.txt missing Sitemap');

const headers = fs.readFileSync(path.join(DIST_DIR, '_headers'), 'utf8');
assert(headers.includes('/i/*') && headers.includes('CDN-Cache-Control: no-store'), '_headers missing no-store on /i/*');
assert(headers.includes('/assets/*') && headers.includes('immutable'), '_headers missing immutable on /assets/*');

const sw = fs.readFileSync(path.join(DIST_DIR, 'sw.js'), 'utf8');
assert(sw.includes("url.pathname.startsWith('/i/')"), 'sw.js missing hard bypass for /i/');
assert(sw.includes("url.pathname.startsWith('/api/')"), 'sw.js missing hard bypass for /api/');

if (errors.length > 0) {
  console.error('SEO verification FAILED:');
  for (const err of errors) console.error(`  - ${err}`);
  process.exit(1);
}

console.log(`SEO verification PASSED: ${htmlFiles.length} HTML pages, ${locs.length} sitemap URLs, JSON-LD, robots.txt, _headers, and sw.js verified.`);
