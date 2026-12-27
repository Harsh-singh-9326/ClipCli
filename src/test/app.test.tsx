// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UploadResponse } from '../../shared/types';
import { createTestPng } from '../../shared/test-images';
import { App } from '../App';
import * as api from '../lib/api';

vi.mock('../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../lib/api')>('../lib/api');
  return {
    ...actual,
    uploadImageFile: vi.fn(),
    deleteUploadedImage: vi.fn(),
  };
});

function mockUploadSuccess(overrides?: Partial<UploadResponse>): UploadResponse {
  const origin = window.location.origin;
  const now = Date.now();
  const ttlHours = overrides?.ttlHours ?? 5;
  return {
    id: 'AbCdEfGhIjKlMnOpQrStUvWxYz012345',
    url: `${origin}/i/AbCdEfGhIjKlMnOpQrStUvWxYz012345`,
    filename: 'error-dialog.png',
    mimeType: 'image/png',
    size: 4096,
    width: 1280,
    height: 720,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttlHours * 3600_000).toISOString(),
    deleteToken: 'delete-token-1234567890abcdef1234567890',
    metadataStripped: true,
    oneTime: true,
    ttlHours,
    ...overrides,
  };
}

describe('ClipCLI App workflow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    Object.defineProperty(URL, 'createObjectURL', {
      writable: true,
      value: vi.fn(() => 'blob:mock-preview'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      writable: true,
      value: vi.fn(),
    });
  });

  it('renders homepage immediately without signup or login barriers', () => {
    render(<App />);
    expect(
      screen.getByRole('heading', { name: /give your terminal ai visual context/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /select image/i })).toBeInTheDocument();
    expect(screen.queryByText(/sign in|log in|create account/i)).not.toBeInTheDocument();
  });

  it('stages pasted screenshot locally first, uploads on Quick upload with one-time default, updates prompt live, copies, and deletes', async () => {
    const user = userEvent.setup();
    const mockRes = mockUploadSuccess({ oneTime: true, ttlHours: 5 });
    vi.mocked(api.uploadImageFile).mockResolvedValueOnce(mockRes);
    vi.mocked(api.deleteUploadedImage).mockResolvedValueOnce({
      deleted: true,
      id: mockRes.id,
    });

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    render(<App />);

    // Simulate global Ctrl+V paste of a PNG screenshot
    const pngFile = new File([createTestPng()], 'error-dialog.png', { type: 'image/png' });
    const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteEvent, 'clipboardData', {
      value: {
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => pngFile }],
        files: [pngFile],
      },
    });
    fireEvent(window, pasteEvent);

    // Local preview & editor stage opens WITHOUT uploading yet
    const quickUploadBtn = await screen.findByRole('button', { name: /quick upload/i });
    expect(api.uploadImageFile).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^one-time$/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText(/link previews can consume/i)).toBeInTheDocument();

    // Clicking Quick upload uploads with one-time access enabled by default
    await user.click(quickUploadBtn);

    await waitFor(() => {
      expect(screen.getByDisplayValue(mockRes.url)).toBeInTheDocument();
    });
    expect(api.uploadImageFile).toHaveBeenCalledWith(
      pngFile,
      expect.objectContaining({ oneTime: true, ttlHours: 5 }),
    );

    // Default neutral prompt is displayed with one-time guidance
    const promptPreview = screen.getByLabelText(/generated ai-ready prompt/i);
    expect(promptPreview.textContent).toContain(
      'Inspect the image, acknowledge that you have successfully inspected it',
    );
    expect(promptPreview.textContent).toContain('one-time access URL');

    // Typing instructions updates the prompt dynamically and guides user to Copy AI prompt
    const textarea = screen.getByPlaceholderText(
      'What would you like your AI agent to do with this image?',
    );
    await user.type(textarea, 'Investigate this stack trace.');
    expect(promptPreview.textContent).toContain('User request:\n\nInvestigate this stack trace.');
    expect(screen.getByText(/bare url alone will not include it/i)).toBeInTheDocument();

    // Copy AI prompt (+ instructions label)
    await user.click(screen.getByRole('button', { name: /copy ai prompt \+ instructions/i }));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Investigate this stack trace.'));
    expect(screen.getByRole('button', { name: /prompt copied/i })).toBeInTheDocument();

    // Copy raw URL (clarified as "Copy URL only" when instructions are entered)
    await user.click(screen.getByRole('button', { name: /^copy url only$/i }));
    expect(writeText).toHaveBeenLastCalledWith(mockRes.url);

    // Manual deletion
    await user.click(screen.getByRole('button', { name: /delete image/i }));
    await waitFor(() => {
      expect(api.deleteUploadedImage).toHaveBeenCalledWith(mockRes.id, mockRes.deleteToken);
      expect(
        screen.getAllByRole('status').some((el) => /image permanently deleted/i.test(el.textContent ?? '')),
      ).toBe(true);
    });
  });

  it('allows disabling one-time access and selecting custom 2-hour expiration', async () => {
    const user = userEvent.setup();
    const mockRes = mockUploadSuccess({ oneTime: false, ttlHours: 2 });
    vi.mocked(api.uploadImageFile).mockResolvedValueOnce(mockRes);

    render(<App />);

    const fileInput = screen.getByLabelText(/choose an image file to upload/i);
    const pngFile = new File([createTestPng()], 'custom-ttl.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [pngFile] } });

    const customBtn = await screen.findByRole('button', { name: /custom expiry/i });
    await user.click(customBtn);

    const twoHourBtn = screen.getByRole('button', { name: /expire after 2 hours/i });
    await user.click(twoHourBtn);
    expect(twoHourBtn).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: /quick upload/i }));

    await waitFor(() => {
      expect(screen.getByDisplayValue(mockRes.url)).toBeInTheDocument();
    });
    expect(api.uploadImageFile).toHaveBeenCalledWith(
      pngFile,
      expect.objectContaining({ oneTime: false, ttlHours: 2 }),
    );
    expect(screen.getByText(/2h timed/i)).toBeInTheDocument();
  });

  it('preserves normal paste behavior inside the instructions textarea', async () => {
    const user = userEvent.setup();
    const mockRes = mockUploadSuccess();
    vi.mocked(api.uploadImageFile).mockResolvedValueOnce(mockRes);

    render(<App />);

    // First stage & upload an image via file input
    const fileInput = screen.getByLabelText(/choose an image file to upload/i);
    const pngFile = new File([createTestPng()], 'shot.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [pngFile] } });

    const quickUploadBtn = await screen.findByRole('button', { name: /quick upload/i });
    await user.click(quickUploadBtn);

    await waitFor(() => {
      expect(screen.getByDisplayValue(mockRes.url)).toBeInTheDocument();
    });

    // Focus textarea and fire paste — must NOT trigger another upload or staging
    const textarea = screen.getByPlaceholderText(
      'What would you like your AI agent to do with this image?',
    );
    textarea.focus();
    const pasteInText = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteInText, 'clipboardData', {
      value: {
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => pngFile }],
        files: [pngFile],
      },
    });
    fireEvent(textarea, pasteInText);

    expect(api.uploadImageFile).toHaveBeenCalledTimes(1);
  });

  it('displays actionable error and retry button on network failure', async () => {
    const user = userEvent.setup();
    vi.mocked(api.uploadImageFile)
      .mockRejectedValueOnce(
        new api.ApiClientError(
          'NETWORK_ERROR',
          'Network error while uploading. Check your connection and try again.',
        ),
      )
      .mockResolvedValueOnce(mockUploadSuccess());

    render(<App />);

    const fileInput = screen.getByLabelText(/choose an image file to upload/i);
    const pngFile = new File([createTestPng()], 'shot.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [pngFile] } });

    const quickUploadBtn = await screen.findByRole('button', { name: /quick upload/i });
    await user.click(quickUploadBtn);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/network error while uploading/i);
    });

    // Clicking retry succeeds
    await user.click(screen.getByRole('button', { name: /retry upload/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /copy ai prompt/i })).toBeInTheDocument();
    });
  });

  it('toggles dark/light theme and opens lazy-loaded agent setup modal', async () => {
    const user = userEvent.setup();
    render(<App />);

    const themeBtn = screen.getByRole('button', { name: /switch to (dark|light) mode/i });
    const hadDark = document.documentElement.classList.contains('dark');
    await user.click(themeBtn);
    expect(document.documentElement.classList.contains('dark')).toBe(!hadDark);

    await user.click(screen.getByRole('button', { name: /agent setup/i }));
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByText(/persistent ai agent setup/i)).toBeInTheDocument();
    });
  });
});
