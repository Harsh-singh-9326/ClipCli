import { describe, expect, it } from 'vitest';
import { createTestPng } from '../../shared/test-images';
import { validateImageFileClient } from '../lib/validation';

describe('validateImageFileClient', () => {
  it('accepts valid PNG files', async () => {
    const png = createTestPng();
    const file = new File([png], 'screen.png', { type: 'image/png' });
    const result = await validateImageFileClient(file);
    expect(result.valid).toBe(true);
  });

  it('rejects empty files', async () => {
    const file = new File([], 'empty.png', { type: 'image/png' });
    const result = await validateImageFileClient(file);
    expect(result.valid).toBe(false);
    expect(result.errorCode).toBe('EMPTY_FILE');
  });

  it('rejects files over size limit', async () => {
    const png = createTestPng();
    const file = new File([png], 'big.png', { type: 'image/png' });
    const result = await validateImageFileClient(file, 10);
    expect(result.valid).toBe(false);
    expect(result.errorCode).toBe('FILE_TOO_LARGE');
  });

  it('rejects SVG and spoofed image signatures', async () => {
    const svg = new File(['<svg></svg>'], 'icon.svg', { type: 'image/svg+xml' });
    expect((await validateImageFileClient(svg)).valid).toBe(false);

    const fakePng = new File(['<html>not a png</html>'], 'fake.png', { type: 'image/png' });
    const res = await validateImageFileClient(fakePng);
    expect(res.valid).toBe(false);
    expect(res.errorCode).toBe('INVALID_FILE_TYPE');
  });
});
