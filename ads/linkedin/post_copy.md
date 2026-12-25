# ClipCLI — LinkedIn Post Copy

## Option 1: Founder / Builder Story
```text
If you use terminal AI coding agents (Codex CLI, Claude Code, Gemini CLI) over SSH or remote VMs, you know the most annoying bottleneck:

Your local clipboard has the screenshot. Your terminal agent can't see it.

So I built ClipCLI — a zero-signup clipboard-to-command-line bridge:
• Press Ctrl+V / ⌘+V anywhere on the page — it uploads automatically
• Strips EXIF/XMP metadata losslessly and validates PNG, JPEG, and WebP
• Generates a temporary direct image URL (curl & wget ready, no cookies or JS)
• Builds a safe, client-side AI prompt that reuses .ai-images/ in your workspace
• Holds up to 20 screenshots in your browser session and auto-deletes after 5 hours

No accounts. No API keys. No tracking cookies.

Try it here: https://clipcli.pages.dev
```

## Option 2: Relatable Workflow Hook
```text
Stop writing essays to explain a screenshot to your terminal coding agent.

With ClipCLI:
1. Take a screenshot
2. Press Ctrl+V at clipcli.pages.dev
3. Press Ctrl+Enter to copy the AI-ready prompt
4. Paste into Codex, Claude Code, or Gemini CLI over SSH

Your agent fetches the image cleanly into .ai-images/, inspects it with vision, and gets right back to work.

Live now (free, no login): https://clipcli.pages.dev
```

## Option 3: Feature & Privacy Breakdown
```text
Built a fast developer utility for sharing visual context with terminal AI agents: ClipCLI.

What makes it different from generic image hosts:
→ Instant paste-to-prompt workflow (no upload buttons or signup walls)
→ Client-side prompt generation (your instructions never touch the backend)
→ Direct raw image bytes via curl/wget for remote servers and tmux
→ Separate 256-bit deletion tokens + automatic 5-hour expiration
→ Optional AGENTS.md / CLAUDE.md / GEMINI.md snippets so you can paste raw URLs

Open it in one tab and keep shipping: https://clipcli.pages.dev
```

## Link Placement Tip
Attach `ClipCLI_LinkedIn_1x1.mp4` (or `ClipCLI_LinkedIn_16x9.mp4`) natively to the post, and include `https://clipcli.pages.dev` directly in the post body (or first comment if preferred).
