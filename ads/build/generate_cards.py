import os
from playwright.sync_api import sync_playwright

CHROMIUM_PATH = (
    "/home/ubuntu/.cache/ms-playwright/chromium_headless_shell-1255/"
    "chrome-headless-shell-linux64/chrome-headless-shell"
)

CARD_HTML = """<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 100%;
    height: 100%;
    background: #111110;
    color: #f2f0ea;
    font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    overflow: hidden;
  }
  .frame {
    position: relative;
    width: 100%;
    height: 100%;
    display: grid;
    grid-template-rows: 76px 1fr;
    background:
      radial-gradient(rgba(242, 240, 234, 0.08) 1px, transparent 1px),
      #111110;
    background-size: 22px 22px;
  }
  .topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 56px;
    border-bottom: 1.5px solid #282724;
    background: #141412;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .brand-name {
    font-size: 26px;
    font-weight: 700;
    letter-spacing: -0.03em;
    color: #f2f0ea;
  }
  .brand-sep {
    width: 1px;
    height: 18px;
    background: #3d3b36;
  }
  .brand-tag {
    font-family: "JetBrains Mono", ui-monospace, monospace;
    font-size: 13px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #938f86;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 7px 14px;
    border: 1px solid #3d3b36;
    background: #171715;
    font-family: "JetBrains Mono", ui-monospace, monospace;
    font-size: 13px;
    color: #f2f0ea;
    border-radius: 4px;
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #34d399;
  }
  .body {
    display: grid;
    grid-template-columns: 1.08fr 0.92fr;
    height: 100%;
  }
  .left {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 46px 48px 42px 56px;
    border-right: 1.5px solid #282724;
    background: #171715;
  }
  .eyebrow {
    font-family: "JetBrains Mono", ui-monospace, monospace;
    font-size: 14px;
    font-weight: 700;
    letter-spacing: 0.1em;
    color: #f0764f;
    text-transform: uppercase;
  }
  h1 {
    margin-top: 18px;
    font-size: 54px;
    font-weight: 700;
    line-height: 1.04;
    letter-spacing: -0.04em;
    color: #f2f0ea;
  }
  h1 span {
    color: #f0764f;
  }
  .sub {
    margin-top: 18px;
    font-size: 20px;
    line-height: 1.45;
    color: #a8a49b;
  }
  .specs {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    border-top: 1px solid #282724;
    padding-top: 20px;
    font-family: "JetBrains Mono", ui-monospace, monospace;
    font-size: 13px;
    color: #f2f0ea;
  }
  .badge {
    padding: 5px 10px;
    border: 1px solid #3d3b36;
    background: #111110;
    border-radius: 4px;
  }
  .badge-accent {
    border-color: rgba(240, 118, 79, 0.45);
    background: rgba(196, 60, 20, 0.16);
    color: #f0764f;
    font-weight: 600;
  }
  .right {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    padding: 40px 44px;
  }
  .viewfinder {
    position: relative;
    width: 100%;
    padding: 28px;
    background: #141412;
    border: 1px solid #282724;
  }
  .vf-corner {
    position: absolute;
    width: 18px;
    height: 18px;
    border-color: #f0764f;
    border-style: solid;
    border-width: 0;
  }
  .tl { top: -2px; left: -2px; border-top-width: 2.5px; border-left-width: 2.5px; }
  .tr { top: -2px; right: -2px; border-top-width: 2.5px; border-right-width: 2.5px; }
  .bl { bottom: -2px; left: -2px; border-bottom-width: 2.5px; border-left-width: 2.5px; }
  .br { bottom: -2px; right: -2px; border-bottom-width: 2.5px; border-right-width: 2.5px; }

  .keys {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 18px;
  }
  .key {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 34px;
    padding: 0 12px;
    background: #1f1e1b;
    border: 1px solid #3d3b36;
    box-shadow: 0 2px 0 #3d3b36;
    border-radius: 4px;
    font-family: "JetBrains Mono", ui-monospace, monospace;
    font-size: 14px;
    font-weight: 700;
    color: #f2f0ea;
  }
  .arrow {
    color: #f0764f;
    font-family: "JetBrains Mono", ui-monospace, monospace;
    font-size: 14px;
    font-weight: 700;
    margin: 0 4px;
  }
  .cmd-box {
    background: #0c0c0b;
    border: 1px solid #282724;
    padding: 16px 18px;
    font-family: "JetBrains Mono", ui-monospace, monospace;
    font-size: 14px;
    line-height: 1.55;
    color: #f2f0ea;
  }
  .cmd-prompt { color: #f0764f; font-weight: 700; }
  .cmd-url { color: #34d399; }
  .cmd-dim { color: #938f86; font-size: 12.5px; margin-top: 8px; display: block; }
  .cta-bar {
    margin-top: 18px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-family: "JetBrains Mono", ui-monospace, monospace;
    font-size: 13px;
  }
  .cta-btn {
    padding: 9px 16px;
    background: #c43c14;
    color: #ffffff;
    font-weight: 700;
    border-radius: 4px;
  }
  .url-text {
    color: #a8a49b;
  }
</style>
</head>
<body>
  <div class="frame">
    <div class="topbar">
      <div class="brand">
        <svg width="30" height="30" viewBox="0 0 28 28" fill="none">
          <path d="M3 9V4.5C3 3.67 3.67 3 4.5 3H9" stroke="#f2f0ea" stroke-width="2.2" stroke-linecap="square"/>
          <path d="M19 3H23.5C24.33 3 25 3.67 25 4.5V9" stroke="#f2f0ea" stroke-width="2.2" stroke-linecap="square"/>
          <path d="M25 19V23.5C25 24.33 24.33 25 23.5 25H19" stroke="#f2f0ea" stroke-width="2.2" stroke-linecap="square"/>
          <path d="M9 25H4.5C3.67 25 3 24.33 3 23.5V19" stroke="#f2f0ea" stroke-width="2.2" stroke-linecap="square"/>
          <path d="M9.25 10.5L13.5 14L9.25 17.5" stroke="#f0764f" stroke-width="2.4" stroke-linecap="square"/>
          <line x1="15.25" y1="17.5" x2="19.5" y2="17.5" stroke="#f0764f" stroke-width="2.4" stroke-linecap="square"/>
        </svg>
        <span class="brand-name">ClipCLI</span>
        <span class="brand-sep"></span>
        <span class="brand-tag">Clipboard → Command Line</span>
      </div>
      <div class="pill"><span class="dot"></span>Zero Signup · Instant URL</div>
    </div>

    <div class="body">
      <div class="left">
        <div>
          <div class="eyebrow">For Codex · Claude Code · Gemini CLI · SSH</div>
          <h1>Give your terminal AI <span>visual context.</span></h1>
          <p class="sub">Paste a screenshot. Copy a prompt. Let your coding agent inspect bugs, diagrams, and UI over SSH.</p>
        </div>
        <div class="specs">
          <span class="badge badge-accent">Ctrl+V → URL in &lt;1s</span>
          <span class="badge">5h auto-delete</span>
          <span class="badge">EXIF stripped</span>
          <span class="badge">curl / wget</span>
        </div>
      </div>

      <div class="right">
        <div class="viewfinder">
          <span class="vf-corner tl"></span>
          <span class="vf-corner tr"></span>
          <span class="vf-corner bl"></span>
          <span class="vf-corner br"></span>

          <div class="keys">
            <span class="key">Ctrl</span>
            <span class="arrow">+</span>
            <span class="key">V</span>
            <span class="arrow">→</span>
            <span class="key" style="border-color:#c43c14;color:#f0764f;">AI Prompt</span>
          </div>

          <div class="cmd-box">
            <span class="cmd-prompt">$</span> curl -fsSL <span class="cmd-url">clipcli.pages.dev/i/Rk4O...</span><br>
            <span class="cmd-dim">1. Reuse .ai-images/ &amp; download safely<br>2. Inspect screenshot with vision<br>3. Fix TS2345 without touching unrelated files</span>
          </div>

          <div class="cta-bar">
            <span class="url-text">clipcli.pages.dev</span>
            <span class="cta-btn">Copy AI Prompt ↵</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>
"""


def main():
    os.makedirs("public", exist_ok=True)
    os.makedirs("ads/x", exist_ok=True)

    with sync_playwright() as p:
        launch_opts = {"executable_path": CHROMIUM_PATH} if os.path.exists(CHROMIUM_PATH) else {}
        browser = p.chromium.launch(**launch_opts)

        # 1. 1200x630 OG / Twitter summary_large_image PNG
        page_og = browser.new_page(viewport={"width": 1200, "height": 630}, device_scale_factor=1)
        page_og.set_content(CARD_HTML, wait_until="networkidle")
        page_og.screenshot(path="public/og-image.png", type="png")
        page_og.close()

        # 2. 1200x675 X / Twitter static ad card PNG
        page_x = browser.new_page(viewport={"width": 1200, "height": 675}, device_scale_factor=1)
        page_x.set_content(CARD_HTML, wait_until="networkidle")
        page_x.screenshot(path="ads/x/ClipCLI_X_card.png", type="png")
        page_x.close()

        browser.close()

    print("Generated public/og-image.png (1200x630) and ads/x/ClipCLI_X_card.png (1200x675)")


if __name__ == "__main__":
    main()
