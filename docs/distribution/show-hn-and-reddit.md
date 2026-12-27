# Ready-to-Post Community Launches (Show HN & Reddit)

Use these drafts to share ClipCLI authentically with developer communities. Post genuinely, answer questions directly, and never spam unrelated threads.

---

## 1. Hacker News (`Show HN`)

**Title:** `Show HN: ClipCLI – Paste screenshots into Claude Code / Codex / Gemini over SSH`  
**URL:** `https://clipcli.pages.dev`

**First Comment (paste right after submitting):**
> Hi HN! I built ClipCLI because I spend most of my day running Claude Code and Codex CLI inside remote Linux VMs over SSH and tmux, and every time I wanted to show the agent a UI bug, error dialog, or architecture diagram from my local clipboard, I had to save a PNG locally, `scp` it up, type the path, and remember to clean it up.
>
> ClipCLI bridges that workflow in a few seconds with zero signup:
>
> - Paste (`Ctrl+V` / `Cmd+V`) stages the screenshot **locally in your browser** first.
> - Built-in 100% client-side HTML5 Canvas editor to **redact, pixelate, blur, crop (resizable), or draw arrows** before anything is uploaded — unredacted pixels never leave your browser.
> - **One-time access by default:** the first successful `GET /i/:id` atomically deletes both the backing file and PostgreSQL record (`DELETE ... RETURNING`). `HEAD` probes and failed reads don't consume the link; unused links auto-expire after 5 hours (or you can toggle Custom Expiry for 1–5h multi-use links).
> - Returns raw validated PNG/JPEG/WebP bytes (`curl`/`wget`-ready, no HTML wrapper, no cookies, lossless EXIF/XMP stripping, `Cache-Control: private, no-store`, `X-Robots-Tag: noindex`).
> - Client-side prompt builder generates safe `.ai-images/` download instructions (your optional instructions never hit the backend).
>
> It's open source and self-hostable (Node + Hono + PostgreSQL + disk, or Cloudflare Workers + R2) for teams that can't send internal screenshots outside their VPC: https://github.com/Harsh-singh-9326/ClipCli
>
> Would love feedback on the one-time link behavior, local editor ergonomics, or self-hosting setup!

---

## 2. Reddit (`r/ClaudeAI`, `r/commandline`, or `r/selfhosted`)

**Title:** `I built a free, zero-signup clipboard-to-SSH screenshot bridge for Claude Code / Codex / Gemini CLI (local redaction + one-time links, self-hostable)`

**Body:**
> If you use Claude Code, Codex CLI, or Gemini CLI over SSH/tmux on a remote server, you can't paste screenshots from your local clipboard directly into the remote terminal.
>
> I got tired of saving files and running `scp` every time I wanted to share a UI bug or diagram, so I built **ClipCLI** (`https://clipcli.pages.dev`):
>
> - **Ctrl+V / Cmd+V** stages your screenshot locally in your browser (zero signup / no API keys).
> - **100% local editor before upload:** redact secrets, pixelate, blur, resizable crop, or draw an arrow to the bug before any bytes hit the server.
> - **One-time links by default:** the URL self-destructs right after your agent downloads it once (or expires after 5h unused). You can also switch to a 1–5h timed link if needed.
> - **EXIF stripped + `curl`-ready raw bytes:** no HTML wrapper, no cookies, no search indexing (`noindex` + `no-store`).
> - **Client-side prompt builder:** copies a prompt telling your agent to download once into `.ai-images/`, inspect it, and never commit `.ai-images/`. Also includes optional `CLAUDE.md` / `AGENTS.md` / `GEMINI.md` snippets so you can paste bare URLs.
> - **Open-source & self-hostable:** includes both a Node + PostgreSQL + SSD server and a Cloudflare Workers + R2 backend if you want to run it inside your own Tailscale/VPC network.
>
> Live: https://clipcli.pages.dev  
> Repo: https://github.com/Harsh-singh-9326/ClipCli
>
> Curious how everyone else handles sharing screenshots with remote SSH agents!
