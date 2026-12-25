import { useCallback, useEffect, useRef, useState } from 'react';
import type { UploadResponse } from '../../shared/types';
import { ApiClientError, deleteUploadedImage, uploadImageFile } from '../lib/api';
import { validateImageFileClient } from '../lib/validation';

export type UploadStatus =
  | 'idle'
  | 'detected'
  | 'validating'
  | 'uploading'
  | 'success'
  | 'error'
  | 'deleting'
  | 'deleted'
  | 'expired';

export interface UploadErrorState {
  code: string;
  message: string;
  canRetry: boolean;
  retryAfterSeconds?: number;
}

export interface SessionUpload {
  upload: UploadResponse;
  previewUrl: string | null;
}

export interface UploadState {
  status: UploadStatus;
  progress: number;
  source?: 'paste' | 'drop' | 'file';
  pendingFile: { name: string; size: number } | null;
  previewUrl: string | null;
  upload: UploadResponse | null;
  history: SessionUpload[];
  error: UploadErrorState | null;
  announcement: string;
}

const MAX_SESSION_HISTORY = 20;

const INITIAL_STATE: UploadState = {
  status: 'idle',
  progress: 0,
  pendingFile: null,
  previewUrl: null,
  upload: null,
  history: [],
  error: null,
  announcement: '',
};

export function useUpload() {
  const [state, setState] = useState<UploadState>(INITIAL_STATE);
  const lastFileRef = useRef<File | null>(null);
  const lastSourceRef = useRef<'paste' | 'drop' | 'file'>('file');
  const abortControllerRef = useRef<AbortController | null>(null);
  const ownedUrlsRef = useRef<Set<string>>(new Set());

  const trackUrl = useCallback((url: string) => {
    ownedUrlsRef.current.add(url);
  }, []);

  const revokeUrl = useCallback((url: string | null) => {
    if (url && ownedUrlsRef.current.has(url)) {
      URL.revokeObjectURL(url);
      ownedUrlsRef.current.delete(url);
    }
  }, []);

  useEffect(() => {
    const urls = ownedUrlsRef.current;
    return () => {
      abortControllerRef.current?.abort();
      for (const u of urls) {
        URL.revokeObjectURL(u);
      }
      urls.clear();
    };
  }, []);

  const startUpload = useCallback(
    async (file: File, source: 'paste' | 'drop' | 'file') => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      lastFileRef.current = file;
      lastSourceRef.current = source;

      const pendingMeta = { name: file.name || 'clipboard-image.png', size: file.size };

      setState((prev) => ({
        ...prev,
        status: source === 'paste' ? 'detected' : 'validating',
        source,
        pendingFile: pendingMeta,
        progress: 0,
        error: null,
        announcement:
          source === 'paste'
            ? 'Clipboard image detected. Validating image.'
            : 'Validating selected image.',
      }));

      const validation = await validateImageFileClient(file);
      if (controller.signal.aborted) return;

      if (!validation.valid) {
        setState((prev) => ({
          ...prev,
          status: 'error',
          pendingFile: null,
          progress: 0,
          error: {
            code: validation.errorCode ?? 'INVALID_FILE_TYPE',
            message: validation.message ?? 'Invalid image file.',
            canRetry: false,
          },
          announcement: validation.message ?? 'Invalid image file.',
        }));
        return;
      }

      const nextPreviewUrl = URL.createObjectURL(file);
      trackUrl(nextPreviewUrl);

      setState((prev) => ({
        ...prev,
        status: 'uploading',
        source,
        pendingFile: pendingMeta,
        progress: 8,
        previewUrl: nextPreviewUrl,
        error: null,
        announcement: 'Uploading image to ClipCLI.',
      }));

      try {
        const result = await uploadImageFile(file, {
          signal: controller.signal,
          onProgress: (percent) => {
            setState((prev) =>
              prev.status === 'uploading' ? { ...prev, progress: percent } : prev,
            );
          },
        });

        if (controller.signal.aborted) {
          revokeUrl(nextPreviewUrl);
          return;
        }

        setState((prev) => {
          const entry: SessionUpload = { upload: result, previewUrl: nextPreviewUrl };
          const deduped = prev.history.filter((item) => item.upload.id !== result.id);
          const nextHistory = [entry, ...deduped];
          if (nextHistory.length > MAX_SESSION_HISTORY) {
            const evicted = nextHistory.splice(MAX_SESSION_HISTORY);
            for (const item of evicted) {
              revokeUrl(item.previewUrl);
            }
          }
          return {
            ...prev,
            status: 'success',
            source,
            pendingFile: null,
            progress: 100,
            previewUrl: nextPreviewUrl,
            upload: result,
            history: nextHistory,
            error: null,
            announcement: 'Image uploaded. Direct link and AI prompt are ready to copy.',
          };
        });
      } catch (err) {
        if (err instanceof ApiClientError && err.code === 'ABORTED') {
          revokeUrl(nextPreviewUrl);
          return;
        }

        const apiErr =
          err instanceof ApiClientError
            ? err
            : new ApiClientError('BACKEND_UNAVAILABLE', 'Upload failed. Please try again.');

        const canRetry =
          apiErr.code === 'NETWORK_ERROR' ||
          apiErr.code === 'BACKEND_UNAVAILABLE' ||
          apiErr.code === 'INTERNAL_ERROR' ||
          apiErr.code === 'RATE_LIMITED' ||
          apiErr.code === 'STORAGE_LIMIT_REACHED';

        setState((prev) => ({
          ...prev,
          status: 'error',
          pendingFile: null,
          progress: 0,
          previewUrl: prev.upload ? prev.previewUrl : null,
          error: {
            code: apiErr.code,
            message: apiErr.message,
            canRetry,
            retryAfterSeconds: apiErr.retryAfterSeconds,
          },
          announcement: apiErr.message,
        }));
      }
    },
    [revokeUrl, trackUrl],
  );

  const selectHistoryItem = useCallback((id: string) => {
    setState((prev) => {
      const found = prev.history.find((item) => item.upload.id === id);
      if (!found) return prev;
      const isItemExpired = Date.now() >= Date.parse(found.upload.expiresAt);
      return {
        ...prev,
        status: isItemExpired ? 'expired' : 'success',
        upload: found.upload,
        previewUrl: found.previewUrl,
        error: null,
        announcement: `Switched to ${found.upload.filename}.`,
      };
    });
  }, []);

  const retryUpload = useCallback(() => {
    if (lastFileRef.current) {
      void startUpload(lastFileRef.current, lastSourceRef.current);
    }
  }, [startUpload]);

  const cancelUpload = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setState((prev) => ({
      ...prev,
      status: prev.upload ? 'success' : 'idle',
      pendingFile: null,
      progress: 0,
      error: null,
      announcement: 'Upload cancelled.',
    }));
  }, []);

  const deleteCurrentImage = useCallback(async () => {
    const current = state.upload;
    if (!current) return false;

    setState((prev) => ({
      ...prev,
      status: 'deleting',
      error: null,
      announcement: 'Deleting image.',
    }));

    try {
      await deleteUploadedImage(current.id, current.deleteToken);
      lastFileRef.current = null;
      setState((prev) => {
        const removed = prev.history.find((h) => h.upload.id === current.id);
        revokeUrl(removed?.previewUrl ?? prev.previewUrl);
        const remaining = prev.history.filter((h) => h.upload.id !== current.id);
        return {
          ...prev,
          status: 'deleted',
          pendingFile: null,
          progress: 0,
          previewUrl: null,
          upload: null,
          history: remaining,
          error: null,
          announcement: 'Image permanently deleted. Its link is no longer accessible.',
        };
      });
      return true;
    } catch (err) {
      const apiErr =
        err instanceof ApiClientError
          ? err
          : new ApiClientError('BACKEND_UNAVAILABLE', 'Failed to delete image.');

      if (apiErr.code === 'NOT_FOUND') {
        lastFileRef.current = null;
        setState((prev) => {
          const removed = prev.history.find((h) => h.upload.id === current.id);
          revokeUrl(removed?.previewUrl ?? prev.previewUrl);
          const remaining = prev.history.filter((h) => h.upload.id !== current.id);
          return {
            ...prev,
            status: 'deleted',
            pendingFile: null,
            progress: 0,
            previewUrl: null,
            upload: null,
            history: remaining,
            error: null,
            announcement: 'Image was already deleted or expired.',
          };
        });
        return true;
      }

      setState((prev) => ({
        ...prev,
        status: 'success',
        error: {
          code: apiErr.code,
          message: apiErr.message,
          canRetry: false,
        },
        announcement: apiErr.message,
      }));
      return false;
    }
  }, [revokeUrl, state.upload]);

  const markExpired = useCallback(() => {
    setState((prev) => {
      if (prev.status !== 'success') return prev;
      return {
        ...prev,
        status: 'expired',
        announcement: 'This image has expired and its link is no longer accessible.',
      };
    });
  }, []);

  const clearError = useCallback(() => {
    setState((prev) => ({
      ...prev,
      status: prev.upload ? 'success' : 'idle',
      error: null,
    }));
  }, []);

  const openNewUpload = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setState((prev) => ({
      ...prev,
      status: 'idle',
      progress: 0,
      pendingFile: null,
      upload: null,
      previewUrl: null,
      error: null,
    }));
  }, []);

  const reset = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    lastFileRef.current = null;
    setState((prev) => ({
      ...INITIAL_STATE,
      history: prev.history,
    }));
  }, []);

  const setValidationError = useCallback((message: string, code = 'INVALID_FILE_TYPE') => {
    setState((prev) => ({
      ...prev,
      status: 'error',
      pendingFile: null,
      error: { code, message, canRetry: false },
      announcement: message,
    }));
  }, []);

  return {
    state,
    startUpload,
    selectHistoryItem,
    retryUpload,
    cancelUpload,
    deleteCurrentImage,
    markExpired,
    clearError,
    openNewUpload,
    reset,
    setValidationError,
  };
}
