import os
import subprocess
import time
from playwright.sync_api import sync_playwright

CHROMIUM_PATH = (
    "/home/ubuntu/.cache/ms-playwright/chromium_headless_shell-1255/"
    "chrome-headless-shell-linux64/chrome-headless-shell"
)
FPS = 60

VARIANTS = [
    {
        "name": "ClipCLI_X_1x1",
        "html": "ads/build/x_1x1.html",
        "audio": "ads/build/audio/linkedin_20s.wav",
        "out": "ads/x/ClipCLI_X_1x1.mp4",
        "width": 1080,
        "height": 1080,
        "duration": 20.0,
    },
    {
        "name": "ClipCLI_X_16x9",
        "html": "ads/build/x_16x9.html",
        "audio": "ads/build/audio/linkedin_20s.wav",
        "out": "ads/x/ClipCLI_X_16x9.mp4",
        "width": 1920,
        "height": 1080,
        "duration": 20.0,
    },
    {
        "name": "ClipCLI_LinkedIn_1x1",
        "html": "ads/build/linkedin_1x1.html",
        "audio": "ads/build/audio/linkedin_20s.wav",
        "out": "ads/linkedin/ClipCLI_LinkedIn_1x1.mp4",
        "width": 1080,
        "height": 1080,
        "duration": 20.0,
    },
    {
        "name": "ClipCLI_LinkedIn_16x9",
        "html": "ads/build/linkedin_16x9.html",
        "audio": "ads/build/audio/linkedin_20s.wav",
        "out": "ads/linkedin/ClipCLI_LinkedIn_16x9.mp4",
        "width": 1920,
        "height": 1080,
        "duration": 20.0,
    },
]


def render_variant(browser, v: dict) -> None:
    t_start = time.time()
    os.makedirs(os.path.dirname(v["out"]), exist_ok=True)
    total_frames = int(FPS * v["duration"])

    ffmpeg_cmd = [
        "/usr/bin/ffmpeg",
        "-y",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "-r",
        str(FPS),
        "-i",
        "-",
        "-i",
        v["audio"],
        "-vf",
        "format=yuv420p",
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-crf",
        "17",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        "-shortest",
        v["out"],
    ]

    proc = subprocess.Popen(
        ffmpeg_cmd,
        stdin=subprocess.PIPE,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )

    page = browser.new_page(
        viewport={"width": v["width"], "height": v["height"]},
        device_scale_factor=1,
    )
    abs_html = "file://" + os.path.abspath(v["html"])
    page.goto(abs_html, wait_until="networkidle")
    page.evaluate("document.fonts.ready")

    for i in range(total_frames):
        t = i / FPS
        page.evaluate(f"window.renderAt({t:.6f})")
        jpg_bytes = page.screenshot(type="jpeg", quality=94)
        proc.stdin.write(jpg_bytes)

    page.close()
    proc.stdin.close()
    stderr_out = proc.stderr.read().decode("utf-8", errors="replace")
    rc = proc.wait()
    if rc != 0:
        raise RuntimeError(f"ffmpeg failed for {v['name']} ({rc}):\n{stderr_out}")

    print(f"Rendered {v['out']} ({total_frames} frames @ {FPS}fps) in {time.time() - t_start:.1f}s")


def main() -> None:
    with sync_playwright() as p:
        launch_opts = {"executable_path": CHROMIUM_PATH} if os.path.exists(CHROMIUM_PATH) else {}
        browser = p.chromium.launch(**launch_opts)
        try:
            for v in VARIANTS:
                render_variant(browser, v)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
