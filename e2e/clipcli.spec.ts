import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator } from '@playwright/test';
import { createTestPng } from '../shared/test-images';

// Valid 1x1 transparent PNG (68 bytes)
const VALID_1X1_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

// Valid 64x64 PNG with strict IEEE CRC-32 checksums for canvas editing & upload tests
const VALID_64X64_PNG = Buffer.from(createTestPng({ width: 64, height: 64 }));

// Sample actual text/background contrast before a theme switch and through its animation.
// A one-pixel canvas composites translucent backgrounds against their ancestors.
async function themeContrastSamples(target: Locator, toggleCount = 1) {
  return target.evaluate(async (element, count) => {
    const themeToggle = document.querySelector<HTMLButtonElement>(
      'button[aria-label^="Switch to "][aria-label$=" mode"]',
    );
    const root = document.documentElement;
    const before = root.classList.contains('dark');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!themeToggle || !context) throw new Error('Unable to sample theme contrast');

    const luminance = (rgba: Uint8ClampedArray) => {
      const [r, g, b] = Array.from(rgba.slice(0, 3), (value) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };

    const sample = () => {
      const ancestors: Element[] = [];
      for (let ancestor: Element | null = element; ancestor; ancestor = ancestor.parentElement) {
        ancestors.unshift(ancestor);
      }
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, 1, 1);
      for (const ancestor of ancestors) {
        context.fillStyle = getComputedStyle(ancestor).backgroundColor;
        context.fillRect(0, 0, 1, 1);
      }
      const background = luminance(context.getImageData(0, 0, 1, 1).data);
      context.fillStyle = getComputedStyle(element).color;
      context.fillRect(0, 0, 1, 1);
      const foreground = luminance(context.getImageData(0, 0, 1, 1).data);
      return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
    };

    const ratios = [sample()];
    // Toggle in the page so the test can observe even the first animated frame.
    const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    for (let i = 0; i < count; i++) {
      themeToggle.click();
      await nextFrame();
      ratios.push(sample());
    }
    const start = performance.now();
    do {
      await nextFrame();
      ratios.push(sample());
    } while (performance.now() - start < 220);

    return {
      changed: root.classList.contains('dark') !== before,
      minimum: Math.min(...ratios),
      transitionsRestored: !root.classList.contains('theme-switching'),
    };
  }, toggleCount);
}

test.describe('ClipCLI End-to-End, Editor, One-Time Access, Accessibility & Responsive Suite', () => {
  test.beforeEach(async ({ page }) => {
    // Silence third-party Cloudflare Web Analytics RUM on localhost (127.0.0.1)
    await page.route('**/*cloudflareinsights.com/**', (route) =>
      route.fulfill({ status: 204, body: '' }),
    );
  });
  test('one-time default workflow: local staging -> quick upload -> HEAD non-consuming -> 1st GET 200 -> 2nd GET 404/410 -> prompt & copy', async ({
    page,
    request,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await page.goto('/');

    // Immediate landing without login/signup barrier
    await expect(
      page.getByRole('heading', { name: /give your terminal ai visual context/i }),
    ).toBeVisible();

    // Select a valid PNG -> enters local staging (NOT uploaded yet)
    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles({
      name: 'terminal-error.png',
      mimeType: 'image/png',
      buffer: VALID_1X1_PNG,
    });

    const quickUploadBtn = page.getByRole('button', { name: /quick upload/i });
    await expect(quickUploadBtn).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('button', { name: /^one-time$/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByText(/link previews can consume/i)).toBeVisible();

    // Click Quick upload
    await quickUploadBtn.click();

    // Direct URL input appears
    const urlInput = page.locator('#direct-image-url');
    await expect(urlInput).toBeVisible({ timeout: 10_000 });
    const directUrl = await urlInput.inputValue();
    expect(directUrl).toMatch(/^http:\/\/127\.0\.0\.1:8787\/i\/[A-Za-z0-9_-]{32}$/);

    // Verify HEAD returns metadata headers and does NOT consume the one-time link
    const headRes1 = await request.head(directUrl);
    expect(headRes1.status()).toBe(200);
    expect(headRes1.headers()['content-type']).toBe('image/png');
    expect(headRes1.headers()['x-image-one-time']).toBe('true');
    expect(headRes1.headers()['x-image-width']).toBe('1');
    expect(headRes1.headers()['x-image-height']).toBe('1');

    const headRes2 = await request.head(directUrl);
    expect(headRes2.status()).toBe(200);

    // First GET returns actual PNG bytes without cookies or JS, with strict no-cache headers
    const directRes = await request.get(directUrl);
    expect(directRes.status()).toBe(200);
    expect(directRes.headers()['content-type']).toBe('image/png');
    expect(directRes.headers()['x-content-type-options']).toBe('nosniff');
    expect(directRes.headers()['x-robots-tag']).toContain('noindex');
    expect(directRes.headers()['cache-control']).toContain('no-store');
    expect(directRes.headers()['cdn-cache-control']).toBe('no-store');
    expect(directRes.headers()['x-image-consumed']).toBe('true');
    const downloadedBytes = await directRes.body();
    expect(downloadedBytes.subarray(0, 8)).toEqual(VALID_1X1_PNG.subarray(0, 8));

    // Second GET must fail immediately (one-time access enforced & deleted)
    const secondRes = await request.get(directUrl);
    expect([404, 410]).toContain(secondRes.status());

    // Prompt explicitly instructs agent to download only once
    const promptPre = page.getByLabel(/generated ai-ready prompt/i);
    await expect(promptPre).toContainText('one-time access URL');
    await expect(promptPre).toContainText('only once');
    await expect(promptPre).toContainText(
      'Inspect the image, acknowledge that you have successfully inspected it',
    );

    // Optional multiline + Unicode instructions update prompt dynamically without backend call
    const instructions = page.getByPlaceholder(
      'What would you like your AI agent to do with this image?',
    );
    await instructions.fill('Explain why build step #2 failed → 日本語テスト\nCheck line 42.');
    await expect(promptPre).toContainText(
      'User request:\n\nExplain why build step #2 failed → 日本語テスト\nCheck line 42.',
    );
    await expect(page.getByText(/bare url alone will not include it/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /copy ai prompt \+ instructions/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /^copy url only$/i })).toBeVisible();

    // Expand & collapse prompt preview
    await page.getByRole('button', { name: /expand/i }).click();
    await expect(page.getByRole('button', { name: /collapse/i })).toBeVisible();
    await page.getByRole('button', { name: /collapse/i }).click();

    // Full-size lightbox inspection
    await page.getByRole('button', { name: /inspect .* at full size/i }).click();
    await expect(page.getByRole('dialog', { name: /full-size preview/i })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: /full-size preview/i })).toBeHidden();

    // Copy buttons provide visual feedback (or clean fallback)
    await page.getByRole('button', { name: /copy ai prompt/i }).click();
    await expect(
      page.getByRole('button', { name: /prompt copied/i }).or(page.getByRole('alert')),
    ).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });

  test('local browser image editor (redact, undo/redo, crop) + custom 2-hour expiration + manual delete', async ({
    page,
    request,
  }) => {
    await page.goto('/');

    await page.locator('input[type="file"]').first().setInputFiles({
      name: 'secret-config.png',
      mimeType: 'image/png',
      buffer: VALID_64X64_PNG,
    });

    const canvas = page.getByLabel(/local image editor canvas/i);
    await expect(canvas).toBeVisible({ timeout: 10_000 });

    // Switch to Custom expiry (2 hours)
    await page.getByRole('button', { name: /custom expiry/i }).click();
    await page.getByRole('button', { name: /expire after 2 hours/i }).click();

    // Perform a local redaction drag on the canvas
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.5);
      await page.mouse.up();
    }

    await expect(page.getByRole('button', { name: /upload edited image/i })).toBeVisible();
    await expect(page.getByText(/1 local edit/i)).toBeVisible();

    // Undo and redo work cleanly
    await page.getByRole('button', { name: /undo edit/i }).click();
    await expect(page.getByRole('button', { name: /quick upload/i })).toBeVisible();
    await page.getByRole('button', { name: /redo edit/i }).click();
    await expect(page.getByRole('button', { name: /upload edited image/i })).toBeVisible();

    // Crop tool: draw selection, resize its bottom-right handle, then apply crop
    await page.getByRole('button', { name: /^crop$/i }).click();
    const cropBox1 = await canvas.boundingBox();
    expect(cropBox1).not.toBeNull();
    if (cropBox1) {
      // Draw initial crop box
      await page.mouse.move(cropBox1.x + cropBox1.width * 0.15, cropBox1.y + cropBox1.height * 0.15);
      await page.mouse.down();
      await page.mouse.move(cropBox1.x + cropBox1.width * 0.6, cropBox1.y + cropBox1.height * 0.6);
      await page.mouse.up();
      const beforeResize = await page.getByText(/^Crop: \d+ × \d+px$/).textContent();

      // Re-measure canvas box and drag bottom-right corner handle outward to resize without redrawing
      const cropBox2 = await canvas.boundingBox();
      expect(cropBox2).not.toBeNull();
      if (cropBox2) {
        await page.mouse.move(cropBox2.x + cropBox2.width * 0.6, cropBox2.y + cropBox2.height * 0.6);
        await page.mouse.down();
        await page.mouse.move(cropBox2.x + cropBox2.width * 0.85, cropBox2.y + cropBox2.height * 0.85);
        await page.mouse.up();
      }
      const afterResize = await page.getByText(/^Crop: \d+ × \d+px$/).textContent();
      expect(afterResize).not.toBe(beforeResize);

      await page.getByRole('button', { name: /apply crop/i }).click();
    }

    // Upload the locally edited image
    await page.getByRole('button', { name: /upload edited image/i }).click();

    const urlInput = page.locator('#direct-image-url');
    await expect(urlInput).toBeVisible({ timeout: 10_000 });
    const directUrl = await urlInput.inputValue();

    // Verify 2h timed link allows multiple downloads
    const get1 = await request.get(directUrl);
    const get2 = await request.get(directUrl);
    expect(get1.status()).toBe(200);
    expect(get2.status()).toBe(200);
    expect(get1.headers()['x-image-one-time']).toBe('false');

    // Manual deletion revokes immediately
    await page.getByRole('button', { name: /delete image/i }).click();
    await expect(
      page.getByRole('status').filter({ hasText: /image permanently deleted/i }).first(),
    ).toBeVisible({ timeout: 10_000 });

    const afterDelete = await request.get(directUrl);
    expect(afterDelete.status()).toBe(404);
  });

  test('rejects invalid SVG upload with clear actionable error', async ({ page }) => {
    await page.goto('/');

    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles({
      name: 'xss.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
    });

    await expect(page.getByRole('alert')).toContainText(/not supported|png, jpeg, or webp/i);
  });

  test('passes WCAG 2.2 AA axe-core accessibility scans across empty, editor, uploaded (dark & light), and modals', async ({
    page,
  }) => {
    await page.goto('/');

    // Empty state scan
    const emptyScan = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(emptyScan.violations).toEqual([]);

    // Stage image -> scan local Image Editor (dark & light)
    await page.locator('input[type="file"]').first().setInputFiles({
      name: 'a11y-shot.png',
      mimeType: 'image/png',
      buffer: VALID_64X64_PNG,
    });
    await expect(page.getByRole('button', { name: /quick upload/i })).toBeVisible({
      timeout: 10_000,
    });

    const editorDarkScan = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(editorDarkScan.violations).toEqual([]);

    // Upload image & scan uploaded workspace
    await page.getByRole('button', { name: /quick upload/i }).click();
    await expect(page.locator('#direct-image-url')).toBeVisible({ timeout: 10_000 });

    const uploadedDarkScan = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(uploadedDarkScan.violations).toEqual([]);

    // Switch theme & scan opposite theme
    await page.getByRole('button', { name: /switch to (dark|light) mode/i }).click();
    const uploadedAltThemeScan = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(uploadedAltThemeScan.violations).toEqual([]);

    // Agent Setup modal scan & keyboard navigation
    await page.getByRole('button', { name: /agent setup/i }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('tab', { name: 'CLAUDE.md' }).click();
    await expect(page.getByText(/Anthropic Claude Code/i)).toBeVisible();
    await page.getByRole('tab', { name: 'GEMINI.md' }).click();
    await expect(page.getByText(/Google Gemini CLI/i)).toBeVisible();

    const modalScan = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(modalScan.violations).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    // Privacy modal
    await page.getByRole('button', { name: /^privacy$/i }).click();
    await expect(page.getByText(/bearer-link access model/i)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
  });

  test('keeps selected Redact and URL label contrast through both theme switches', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/');
    await page.locator('input[type="file"]').first().setInputFiles({
      name: 'contrast-check.png',
      mimeType: 'image/png',
      buffer: VALID_64X64_PNG,
    });
    const redact = page.getByRole('button', { name: /^redact$/i });
    await expect(redact).toHaveAttribute('aria-pressed', 'true');
    const redactLabel = redact.locator('span');

    for (const direction of ['light to dark', 'dark to light']) {
      const result = await themeContrastSamples(redactLabel);
      expect(result.changed).toBe(true);
      expect.soft(result.minimum, `Redact contrast ${direction}`).toBeGreaterThanOrEqual(4.5);
    }

    await page.getByRole('button', { name: /quick upload/i }).click();
    await expect(page.locator('#direct-image-url')).toBeVisible();
    const urlLabel = page.locator('label[for="direct-image-url"]');

    for (const direction of ['light to dark', 'dark to light']) {
      const result = await themeContrastSamples(urlLabel);
      expect(result.changed).toBe(true);
      expect.soft(result.minimum, `URL label contrast ${direction}`).toBeGreaterThanOrEqual(4.5);
      expect(result.transitionsRestored).toBe(true);
    }

    const rapid = await themeContrastSamples(urlLabel, 3);
    expect(rapid.changed).toBe(true);
    expect(rapid.minimum, 'URL label contrast after rapid toggles').toBeGreaterThanOrEqual(4.5);
    expect(rapid.transitionsRestored).toBe(true);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    const reducedMotion = await themeContrastSamples(urlLabel);
    expect(reducedMotion.changed).toBe(true);
    expect(reducedMotion.minimum, 'URL label contrast with reduced motion').toBeGreaterThanOrEqual(4.5);
    expect(reducedMotion.transitionsRestored).toBe(true);
  });

  test('has zero horizontal overflow across 320px to 1920px viewports in empty, editor, and uploaded states', async ({
    page,
  }) => {
    const widths = [320, 375, 390, 768, 1024, 1440, 1920];
    await page.goto('/');

    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow, `Unexpected horizontal overflow at empty ${width}px`).toBe(false);
    }

    // Stage image -> check editor across all viewports
    await page.locator('input[type="file"]').first().setInputFiles({
      name: 'responsive-check.png',
      mimeType: 'image/png',
      buffer: VALID_64X64_PNG,
    });
    await expect(page.getByRole('button', { name: /quick upload/i })).toBeVisible({
      timeout: 10_000,
    });

    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow, `Unexpected horizontal overflow at editor ${width}px`).toBe(false);
    }

    // Upload image -> check workspace across all viewports
    await page.getByRole('button', { name: /quick upload/i }).click();
    await expect(page.locator('#direct-image-url')).toBeVisible({ timeout: 10_000 });

    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow, `Unexpected horizontal overflow at uploaded ${width}px`).toBe(false);
    }
  });
});
