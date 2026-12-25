import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// Valid 1x1 transparent PNG (68 bytes)
const VALID_1X1_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

test.describe('ClipCLI End-to-End, Accessibility & Responsive Suite', () => {
  test('complete upload, direct HTTP download, unicode prompt, lightbox, copy, and secure delete workflow', async ({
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

    // Upload a valid PNG via file chooser input
    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles({
      name: 'terminal-error.png',
      mimeType: 'image/png',
      buffer: VALID_1X1_PNG,
    });

    // Direct URL input appears
    const urlInput = page.locator('#direct-image-url');
    await expect(urlInput).toBeVisible({ timeout: 10_000 });
    const directUrl = await urlInput.inputValue();
    expect(directUrl).toMatch(/^http:\/\/127\.0\.0\.1:8787\/i\/[A-Za-z0-9_-]{32}$/);

    // Verify direct URL returns actual PNG bytes without cookies or JS
    const directRes = await request.get(directUrl);
    expect(directRes.status()).toBe(200);
    expect(directRes.headers()['content-type']).toBe('image/png');
    expect(directRes.headers()['x-content-type-options']).toBe('nosniff');
    expect(directRes.headers()['x-robots-tag']).toContain('noindex');
    expect(directRes.headers()['cache-control']).toContain('no-store');
    const downloadedBytes = await directRes.body();
    expect(downloadedBytes.subarray(0, 8)).toEqual(VALID_1X1_PNG.subarray(0, 8));

    // Verify HEAD returns metadata headers
    const headRes = await request.head(directUrl);
    expect(headRes.status()).toBe(200);
    expect(headRes.headers()['content-type']).toBe('image/png');
    expect(headRes.headers()['x-image-width']).toBe('1');
    expect(headRes.headers()['x-image-height']).toBe('1');

    // Neutral prompt initially (no assumed task)
    const promptPre = page.getByLabel(/generated ai-ready prompt/i);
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

    // Delete image manually and verify immediate revocation
    await page.getByRole('button', { name: /delete image/i }).click();
    await expect(
      page.getByRole('status').filter({ hasText: /image permanently deleted/i }).first(),
    ).toBeVisible({ timeout: 10_000 });

    const afterDeleteRes = await request.get(directUrl);
    expect(afterDeleteRes.status()).toBe(404);
    expect(consoleErrors).toEqual([]);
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

  test('passes WCAG 2.2 AA axe-core accessibility scans in dark & light themes and modals', async ({
    page,
  }) => {
    await page.goto('/');

    // Empty state scan
    const emptyScan = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(emptyScan.violations).toEqual([]);

    // Upload image & scan uploaded workspace
    await page.locator('input[type="file"]').first().setInputFiles({
      name: 'a11y-shot.png',
      mimeType: 'image/png',
      buffer: VALID_1X1_PNG,
    });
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

  test('has zero horizontal overflow across 320px to 1920px viewports', async ({ page }) => {
    const widths = [320, 375, 390, 768, 1024, 1440, 1920];
    await page.goto('/');

    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow, `Unexpected horizontal overflow at empty ${width}px`).toBe(false);
    }

    // Upload image and re-check all viewports in workspace state
    await page.locator('input[type="file"]').first().setInputFiles({
      name: 'responsive-check.png',
      mimeType: 'image/png',
      buffer: VALID_1X1_PNG,
    });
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
