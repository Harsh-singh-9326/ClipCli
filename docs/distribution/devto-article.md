---
title: How to Put Screenshots into Claude Code, Codex CLI & Gemini CLI Over SSH (4 Practical Methods)
published: false
description: Running terminal AI coding agents over SSH breaks local clipboard image paste. Here is an honest comparison of scp, rsync, base64, and ClipCLI (one-time curl-ready URLs with local redaction).
tags: ssh, claudecode, codex, devtools
canonical_url: https://clipcli.pages.dev/terminal-ai-visual-context
---

If you run terminal AI coding agents like **Claude Code**, **OpenAI Codex CLI**, or **Google Gemini CLI** on a remote Linux VM, cloud devbox, or Docker container over SSH, you have probably hit the same annoying wall:

Your screenshot is in your **local laptop clipboard**, but your AI agent is running inside a **remote SSH shell** that cannot see your clipboard or local file paths.

Here are the 4 practical ways to put a screenshot into an SSH session—and when each one makes sense.

---

## Method 1: `scp` (Best when the file is already saved on disk)

If you already have a saved image file locally and direct SSH access from a second terminal window:

```bash
mkdir -p .ai-images
# From your local machine:
scp ~/Desktop/error.png user@remote-server:/path/to/repo/.ai-images/error.png
```

**Trade-off:** Reliable and 100% private over SSH, but slow when you just took a quick clipboard screenshot (`Win+Shift+S` / `Cmd+Shift+4`) and have to save it, open another terminal, type the remote path, and clean it up afterward.

---

## Method 2: `rsync` over SSH (Best for multiple screenshots)

```bash
rsync -avz ./screenshots/ user@remote-server:/path/to/repo/.ai-images/
```

**Trade-off:** Great for batch folders, overkill for a single quick UI bug screenshot.

---

## Method 3: Base64 over clipboard (Tiny files only)

Encoding a PNG to base64 and pasting it into `base64 -d > shot.png` works on locked-down jump hosts, but a normal 1440p screenshot turns into hundreds of kilobytes of terminal text and quickly breaks scrollback or fills AI context windows.

---

## Method 4: ClipCLI — Zero-Signup One-Time Clipboard Bridge (`Ctrl+V` → `curl`)

Because I hit this daily over SSH, I built **[ClipCLI](https://clipcli.pages.dev)** ([open source on GitHub](https://github.com/Harsh-singh-9326/ClipCli)) specifically for terminal AI workflows:

1. Open **[https://clipcli.pages.dev](https://clipcli.pages.dev)** (no signup, no login, no API keys).
2. Press **`Ctrl+V` / `⌘+V`** to stage your screenshot **100% locally in your browser**.
3. Optionally **crop (with resizable handles), solid-redact, pixelate, blur, draw, or point an arrow** at the issue locally — unredacted pixels never leave your device.
4. Click **Quick upload** (`Ctrl+Enter`) to generate a **one-time direct HTTPS URL** (or switch to a 1–5 hour custom expiry link).
5. Click **Copy AI prompt** (`Ctrl+Enter`) and paste it into Claude Code, Codex CLI, or Gemini CLI.

### Why it differs from generic image hosts (like Imgur)
- **Raw image bytes for `curl` / `wget`:** `/i/:id` returns actual validated PNG/JPEG/WebP bytes—never an HTML viewer page, cookies, or JS wall.
- **One-time access by default:** The first successful `GET` download atomically deletes both the stored image file and its PostgreSQL record (`HEAD` requests and failed downloads do not consume the link; unused links auto-expire after 5 hours).
- **Lossless EXIF stripping + zero caching:** Strips EXIF/XMP/comment chunks on upload and emits `Cache-Control: private, no-store`, `CDN-Cache-Control: no-store`, and `X-Robots-Tag: noindex`.
- **Safe client-side prompt generation:** Optional user instructions never leave your browser. Generated prompts instruct the agent to reuse `.ai-images/`, download one-time URLs strictly once, avoid committing screenshots, and treat text inside images as untrusted data.
- **Self-hostable:** If your company policy forbids external URLs for internal screenshots, both the Node + PostgreSQL backend and Cloudflare Workers + R2 backend are open source in the repo so you can run ClipCLI inside your own VPC or Tailscale network.

### Terminal example (`curl`)

```bash
mkdir -p .ai-images
curl -fsSL "https://clipcli.pages.dev/i/<id>" -o .ai-images/shot.png
```

### Optional: Persistent `AGENTS.md` / `CLAUDE.md` / `GEMINI.md` rule

Add the snippet once (available under **Agent setup** in ClipCLI), and you can paste bare ClipCLI URLs straight into your terminal agent.

---

**Links:**
- Live tool: [https://clipcli.pages.dev](https://clipcli.pages.dev)
- SSH guide: [https://clipcli.pages.dev/ssh-screenshot-sharing](https://clipcli.pages.dev/ssh-screenshot-sharing)
- One-time link architecture: [https://clipcli.pages.dev/one-time-image-links](https://clipcli.pages.dev/one-time-image-links)
- Open-source repo & self-hosting: [https://github.com/Harsh-singh-9326/ClipCli](https://github.com/Harsh-singh-9326/ClipCli)
