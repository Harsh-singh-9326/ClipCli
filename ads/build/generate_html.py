import os

HTML_TEMPLATE = """<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: __WIDTH__px;
    height: __HEIGHT__px;
    overflow: hidden;
    background: #111110;
    color: #f2f0ea;
    font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  }
  .stage {
    position: relative;
    width: 100%;
    height: 100%;
    background:
      radial-gradient(rgba(242, 240, 234, 0.075) 1px, transparent 1px),
      #111110;
    background-size: 24px 24px;
    overflow: hidden;
  }
  .topbar {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 76px;
    padding: 0 64px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-bottom: 1.5px solid #282724;
    background: rgba(17, 17, 16, 0.94);
    z-index: 20;
  }
  .brand { display: flex; align-items: center; gap: 14px; }
  .brand-name { font-size: 26px; font-weight: 700; letter-spacing: -0.03em; }
  .brand-pill {
    font-family: "JetBrains Mono", ui-monospace, monospace;
    font-size: 13px;
    color: #f0764f;
    border: 1px solid rgba(240, 118, 79, 0.4);
    background: rgba(196, 60, 20, 0.14);
    padding: 5px 12px;
    border-radius: 4px;
  }
  .scene {
    position: absolute;
    inset: 76px 0 0 0;
    padding: 60px 64px;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .layout-16x9 {
    width: 100%;
    height: 100%;
    display: grid;
    grid-template-columns: 0.95fr 1.05fr;
    gap: 56px;
    align-items: center;
  }
  .layout-1x1 {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 36px;
    align-items: center;
    text-align: center;
  }
  .eyebrow {
    font-family: "JetBrains Mono", ui-monospace, monospace;
    font-size: 15px;
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: #f0764f;
  }
  .headline {
    margin-top: 14px;
    font-size: __HEADLINE_PX__px;
    font-weight: 800;
    line-height: 1.02;
    letter-spacing: -0.04em;
    color: #f2f0ea;
  }
  .headline .hi { color: #f0764f; }
  .headline .ok { color: #34d399; }
  .subcopy {
    margin-top: 18px;
    font-size: 23px;
    line-height: 1.45;
    color: #a8a49b;
  }
  .card {
    position: relative;
    width: 100%;
    background: #171715;
    border: 1.5px solid #3d3b36;
    padding: 30px;
    text-align: left;
  }
  .vf {
    position: absolute;
    width: 20px;
    height: 20px;
    border-color: #f0764f;
    border-style: solid;
    border-width: 0;
  }
  .tl { top: -2px; left: -2px; border-top-width: 3px; border-left-width: 3px; }
  .tr { top: -2px; right: -2px; border-top-width: 3px; border-right-width: 3px; }
  .bl { bottom: -2px; left: -2px; border-bottom-width: 3px; border-left-width: 3px; }
  .br { bottom: -2px; right: -2px; border-bottom-width: 3px; border-right-width: 3px; }

  .keyrow {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 22px;
  }
  .keycap {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 46px;
    padding: 0 18px;
    background: #21201d;
    border: 1.5px solid #524f48;
    box-shadow: 0 4px 0 #3d3b36;
    border-radius: 5px;
    font-family: "JetBrains Mono", ui-monospace, monospace;
    font-size: 18px;
    font-weight: 700;
    color: #f2f0ea;
  }
  .keycap.active {
    background: #c43c14;
    border-color: #f0764f;
    box-shadow: 0 1px 0 #7c240a;
    transform: translateY(3px);
    color: #ffffff;
  }
  .term {
    background: #0d0d0c;
    border: 1px solid #282724;
    padding: 20px 22px;
    font-family: "JetBrains Mono", ui-monospace, monospace;
    font-size: 16px;
    line-height: 1.6;
    color: #f2f0ea;
  }
  .term .err { color: #f87171; }
  .term .url { color: #34d399; }
  .term .dim { color: #938f86; }
  .term .acc { color: #f0764f; font-weight: 700; }
  .progress-track {
    margin-top: 18px;
    height: 6px;
    width: 100%;
    background: #282724;
    overflow: hidden;
  }
  .progress-fill {
    height: 100%;
    background: #c43c14;
  }
  .cta-pill {
    display: inline-flex;
    align-items: center;
    gap: 12px;
    margin-top: 22px;
    padding: 15px 28px;
    background: #c43c14;
    color: #ffffff;
    font-family: "JetBrains Mono", ui-monospace, monospace;
    font-size: 18px;
    font-weight: 700;
    border-radius: 5px;
  }
  .specs-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 14px;
    margin-top: 24px;
    width: 100%;
  }
  .spec-item {
    border: 1px solid #282724;
    background: #171715;
    padding: 14px 18px;
    font-family: "JetBrains Mono", ui-monospace, monospace;
    text-align: left;
  }
  .spec-k { font-size: 11px; color: #938f86; text-transform: uppercase; letter-spacing: 0.08em; }
  .spec-v { font-size: 16px; color: #f2f0ea; font-weight: 700; margin-top: 4px; }
</style>
</head>
<body>
  <div class="stage" id="stage">
    <div class="topbar">
      <div class="brand">
        <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
          <path d="M3 9V4.5C3 3.67 3.67 3 4.5 3H9" stroke="#f2f0ea" stroke-width="2.2" stroke-linecap="square"/>
          <path d="M19 3H23.5C24.33 3 25 3.67 25 4.5V9" stroke="#f2f0ea" stroke-width="2.2" stroke-linecap="square"/>
          <path d="M25 19V23.5C25 24.33 24.33 25 23.5 25H19" stroke="#f2f0ea" stroke-width="2.2" stroke-linecap="square"/>
          <path d="M9 25H4.5C3.67 25 3 24.33 3 23.5V19" stroke="#f2f0ea" stroke-width="2.2" stroke-linecap="square"/>
          <path d="M9.25 10.5L13.5 14L9.25 17.5" stroke="#f0764f" stroke-width="2.4" stroke-linecap="square"/>
          <line x1="15.25" y1="17.5" x2="19.5" y2="17.5" stroke="#f0764f" stroke-width="2.4" stroke-linecap="square"/>
        </svg>
        <span class="brand-name">ClipCLI</span>
      </div>
      <div class="brand-pill" id="top-status">CLIPBOARD → TERMINAL</div>
    </div>

    <div class="scene" id="scene"></div>
  </div>

<script>
const DURATION = __DURATION__;
const IS_WIDE = __IS_WIDE__;

function spring(t) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return 1 - Math.exp(-8 * t) * Math.cos(10 * t);
}

function clamp01(x) { return Math.max(0, Math.min(1, x)); }

function vfCorners() {
  return '<span class="vf tl"></span><span class="vf tr"></span><span class="vf bl"></span><span class="vf br"></span>';
}

window.renderAt = function(t) {
  const stage = document.getElementById('stage');
  const scene = document.getElementById('scene');
  const topStatus = document.getElementById('top-status');

  // Normalized scene boundaries for 16s (X) vs 20s (LinkedIn)
  const s1End = DURATION * 0.14;  // ~2.2s / 2.8s
  const s2End = DURATION * 0.48;  // ~7.7s / 9.6s
  const s3End = DURATION * 0.80;  // ~12.8s / 16.0s

  // Micro screen-shake on scene impacts
  let shakeX = 0, shakeY = 0;
  for (const cut of [0.02, s1End, s2End, s3End]) {
    const dt = t - cut;
    if (dt >= 0 && dt < 0.14) {
      const mag = (1 - dt / 0.14) * 5;
      shakeX = Math.sin(dt * 90) * mag;
      shakeY = Math.cos(dt * 75) * mag;
    }
  }
  stage.style.transform = `translate(${shakeX.toFixed(1)}px, ${shakeY.toFixed(1)}px)`;

  const wrapClass = IS_WIDE ? 'layout-16x9' : 'layout-1x1';

  if (t < s1End) {
    // SCENE 1: Instant Scroll-Stop Hook
    const p = spring(clamp01(t / 0.35));
    topStatus.textContent = 'POV: SSH SESSION';
    const leftHtml = `
      <div style="transform: scale(${0.92 + 0.08 * p}); opacity: ${Math.min(1, t * 8 + 0.4)};">
        <div class="eyebrow">01 / THE TERMINAL PROBLEM</div>
        <h1 class="headline">SSH CAN&rsquo;T <span class="hi">SEE</span> YOUR SCREENSHOT.</h1>
        <p class="subcopy">You&rsquo;re in Codex or Claude Code on a remote VM. Trying to describe a UI bug in text.</p>
      </div>
    `;
    const rightHtml = `
      <div class="card" style="transform: perspective(900px) rotateY(${IS_WIDE ? -4 : 0}deg) scale(${0.94 + 0.06 * p});">
        ${vfCorners()}
        <div class="term">
          <span class="dim">ubuntu@prod:~/app$</span> claude<br><br>
          <span class="err">✗ Cannot attach local clipboard image over SSH</span><br>
          <span class="dim">&gt; &ldquo;uhh the button on the top right is clipped...&rdquo;</span><br><br>
          <span class="acc">STOP TYPING PARAGRAPHS.</span>
        </div>
      </div>
    `;
    scene.innerHTML = `<div class="${wrapClass}">${leftHtml}${rightHtml}</div>`;
  } else if (t < s2End) {
    // SCENE 2: Ctrl+V -> Instant Upload -> URL + Prompt
    const localT = t - s1End;
    const dur = s2End - s1End;
    const p = spring(clamp01(localT / 0.35));
    const pasted = localT > dur * 0.22;
    const uploaded = localT > dur * 0.50;
    const pct = uploaded ? 100 : Math.min(96, Math.round((localT / (dur * 0.50)) * 100));
    topStatus.textContent = uploaded ? 'LIVE · 419MS UPLOAD' : 'CLIPBOARD CAPTURED';

    const leftHtml = `
      <div style="transform: translateY(${(1 - p) * 18}px);">
        <div class="eyebrow">02 / PASTE → INSTANT URL</div>
        <h1 class="headline">PRESS <span class="hi">CTRL+V.</span> GET AN AI PROMPT.</h1>
        <p class="subcopy">Auto-uploads in &lt;500ms, strips EXIF metadata, and builds a safe prompt locally.</p>
      </div>
    `;
    const rightHtml = `
      <div class="card" style="transform: perspective(900px) rotateY(${IS_WIDE ? -3 : 0}deg);">
        ${vfCorners()}
        <div class="keyrow">
          <span class="keycap ${pasted ? 'active' : ''}">Ctrl</span>
          <span style="color:#938f86;font-weight:700;">+</span>
          <span class="keycap ${pasted ? 'active' : ''}">V</span>
          <span style="color:#f0764f;font-family:monospace;font-weight:700;">→</span>
          <span class="keycap" style="border-color:${uploaded ? '#34d399' : '#3d3b36'};color:${uploaded ? '#34d399' : '#938f86'};">
            ${uploaded ? 'URL READY' : 'UPLOADING...'}
          </span>
        </div>
        <div class="term">
          <span class="dim">DIRECT URL:</span><br>
          <span class="url">${uploaded ? 'https://clipcli.pages.dev/i/Rk4OMIU5TN...' : 'uploading ts-build-error.png (' + pct + '%)'}</span><br><br>
          <span class="dim">PROMPT PREVIEW:</span><br>
          1. Reuse <span class="acc">.ai-images/</span> &amp; download<br>
          2. Inspect image with vision<br>
          3. Fix TS2345 without touching unrelated files
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width:${pct}%;background:${uploaded ? '#34d399' : '#c43c14'};"></div>
        </div>
      </div>
    `;
    scene.innerHTML = `<div class="${wrapClass}">${leftHtml}${rightHtml}</div>`;
  } else if (t < s3End) {
    // SCENE 3: Terminal Agent Payoff + Differentiators
    const localT = t - s2End;
    const p = spring(clamp01(localT / 0.35));
    topStatus.textContent = 'CURL / WGET READY';

    const leftHtml = `
      <div style="transform: scale(${0.95 + 0.05 * p});">
        <div class="eyebrow">03 / TERMINAL PAYOFF</div>
        <h1 class="headline">YOUR AGENT <span class="ok">SEES</span> THE BUG.</h1>
        <div class="specs-grid">
          <div class="spec-item"><div class="spec-k">Auth</div><div class="spec-v">Zero Signup</div></div>
          <div class="spec-item"><div class="spec-k">Session</div><div class="spec-v">20 Images In-Browser</div></div>
          <div class="spec-item"><div class="spec-k">Privacy</div><div class="spec-v">EXIF Stripped</div></div>
          <div class="spec-item"><div class="spec-k">Retention</div><div class="spec-v">5h Auto-Delete</div></div>
        </div>
      </div>
    `;
    const rightHtml = `
      <div class="card" style="transform: perspective(900px) rotateY(${IS_WIDE ? -3 : 0}deg);">
        ${vfCorners()}
        <div class="term">
          <span class="acc">$</span> curl -fsSL <span class="url">clipcli.pages.dev/i/Rk4O...</span> -o .ai-images/bug.png<br>
          <span class="ok">✓ 200 OK · PNG 1920x1080 · 209 KB</span><br><br>
          <span class="dim">[Agent Vision]</span> Inspected <span class="acc">.ai-images/bug.png</span>.<br>
          Found clipped header button at <span class="url">OutputPanel.tsx:66</span>.<br>
          <span class="ok">✓ Patched cleanly.</span>
        </div>
      </div>
    `;
    scene.innerHTML = `<div class="${wrapClass}">${leftHtml}${rightHtml}</div>`;
  } else {
    // SCENE 4: Loopable End-Card + CTA
    const localT = t - s3End;
    const p = spring(clamp01(localT / 0.35));
    topStatus.textContent = 'CLIPCLI.PAGES.DEV';

    const endHtml = `
      <div style="max-width:860px;margin:0 auto;text-align:center;transform:scale(${0.92 + 0.08 * p});">
        <div class="eyebrow">CLIPBOARD → COMMAND LINE</div>
        <h1 class="headline" style="font-size:${IS_WIDE ? 72 : 64}px;margin-top:16px;">
          PASTE. COPY. <span class="hi">LET YOUR AI SEE.</span>
        </h1>
        <p class="subcopy" style="max-width:640px;margin:20px auto 0;">
          Free · No Login · Codex, Claude Code, Gemini CLI &amp; SSH
        </p>
        <div class="cta-pill" style="transform:scale(${0.96 + 0.04 * Math.sin(localT * 6)});">
          <span>clipcli.pages.dev</span>
          <span>↵</span>
        </div>
      </div>
    `;
    scene.innerHTML = endHtml;
  }
};
</script>
</body>
</html>
"""


def write_variant(path: str, width: int, height: int, duration: float) -> None:
    is_wide = "true" if width > height else "false"
    headline_px = 60 if width > height else 56
    html = (
        HTML_TEMPLATE.replace("__WIDTH__", str(width))
        .replace("__HEIGHT__", str(height))
        .replace("__DURATION__", f"{duration:.1f}")
        .replace("__IS_WIDE__", is_wide)
        .replace("__HEADLINE_PX__", str(headline_px))
    )
    with open(path, "w", encoding="utf-8") as f:
        f.write(html)


def main() -> None:
    os.makedirs("ads/build", exist_ok=True)
    write_variant("ads/build/x_1x1.html", 1080, 1080, 20.0)
    write_variant("ads/build/x_16x9.html", 1920, 1080, 20.0)
    write_variant("ads/build/linkedin_1x1.html", 1080, 1080, 20.0)
    write_variant("ads/build/linkedin_16x9.html", 1920, 1080, 20.0)
    print("Generated 4 HTML ad templates (20.0s each) in ads/build/")


if __name__ == "__main__":
    main()
