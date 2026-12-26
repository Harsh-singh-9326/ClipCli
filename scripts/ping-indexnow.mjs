// Submit public ClipCLI URLs to IndexNow (Bing, Yandex, Seznam, Naver)
// Usage: node scripts/ping-indexnow.mjs
// Strictly submits only public documentation/homepage URLs — never /i/* or /api/*.

const HOST = 'clipcli.pages.dev';
const KEY = '4b9c8e71a2d34f5690b1c2d3e4f5a6b7';
const KEY_LOCATION = `https://${HOST}/${KEY}.txt`;

const PUBLIC_URLS = [
  `https://${HOST}/`,
  `https://${HOST}/claude-code-image-sharing`,
  `https://${HOST}/codex-cli-image-sharing`,
  `https://${HOST}/gemini-cli-image-sharing`,
  `https://${HOST}/one-time-image-links`,
  `https://${HOST}/terminal-ai-visual-context`,
  `https://${HOST}/ssh-screenshot-sharing`,
  `https://${HOST}/clipboard-to-terminal`,
  `https://${HOST}/temporary-image-hosting`,
  `https://${HOST}/self-hosting`,
  `https://${HOST}/docs`,
  `https://${HOST}/faq`,
];

async function main() {
  const res = await fetch('https://api.indexnow.org/IndexNow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      host: HOST,
      key: KEY,
      keyLocation: KEY_LOCATION,
      urlList: PUBLIC_URLS,
    }),
  });

  console.log(`IndexNow response: HTTP ${res.status} ${res.statusText}`);
  const text = await res.text();
  if (text) console.log(text);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
