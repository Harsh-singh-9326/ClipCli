import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_ONE_TIME,
  DEFAULT_TTL_HOURS,
  type TtlHours,
} from '../../shared/constants';
import type { UploadAccessOptions, UploadResponse } from '../../shared/types';
import { ApiClientError, deleteUploadedImage, uploadImageFile } from '../lib/api';
import { validateImageFileClient } from '../lib/validation';

export type UploadStatus =
  | 'idle'
  | 'detected'
  | 'validating'
  | 'staging'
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
  stagedFile: File | null;
  stagedPreviewUrl: string | null;
  oneTime: boolean;
  ttlHours: TtlHours;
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
  stagedFile: null,
  stagedPreviewUrl: null,
  oneTime: DEFAULT_ONE_TIME,
  ttlHours: DEFAULT_TTL_HOURS,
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
  const lastAccessRef = useRef<UploadAccessOptions>({
    oneTime: DEFAULT_ONE_TIME,
    ttlHours: DEFAULT_TTL_HOURS,
  });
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

  const setOneTime = useCallback((oneTime: boolean) => {
    setState((prev) => ({ ...prev, oneTime }));
  }, []);

  const setTtlHours = useCallback((ttlHours: TtlHours) => {
    setState((prev) => ({ ...prev, ttlHours }));
  }, []);

  /**
   * Validates an image locally and enters the local preview/editor staging state.
   * Zero bytes are uploaded until the user clicks Quick Upload or Upload Edited Image.
   */
  const stageFile = useCallback(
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
            ? 'Clipboard image detected. Validating locally.'
            : 'Validating selected image locally.',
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

      const nextStagedUrl = URL.createObjectURL(file);
      trackUrl(nextStagedUrl);

      setState((prev) => {
        if (prev.stagedPreviewUrl && prev.stagedPreviewUrl !== prev.previewUrl) {
          revokeUrl(prev.stagedPreviewUrl);
        }
        return {
          ...prev,
          status: 'staging',
          source,
          pendingFile: pendingMeta,
          stagedFile: file,
          stagedPreviewUrl: nextStagedUrl,
          progress: 0,
          error: null,
          announcement:
            'Image ready locally. Edit or redact in your browser, choose one-time or timed expiry, then upload.',
        };
      });
    },
    [revokeUrl, trackUrl],
  );

  const performUpload = useCallback(
    async (
      file: File,
      source: 'paste' | 'drop' | 'file',
      access: Required<UploadAccessOptions>,
    ) => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      lastFileRef.current = file;
      lastSourceRef.current = source;
      lastAccessRef.current = access;

      const pendingMeta = { name: file.name || 'clipboard-image.png', size: file.size };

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

      setState((prev) => {
        if (prev.stagedPreviewUrl && prev.stagedPreviewUrl !== prev.previewUrl) {
          revokeUrl(prev.stagedPreviewUrl);
        }
        return {
          ...prev,
          status: 'uploading',
          source,
          pendingFile: pendingMeta,
          stagedFile: null,
          stagedPreviewUrl: null,
          progress: 8,
          previewUrl: nextPreviewUrl,
          error: null,
          announcement: 'Uploading image to ClipCLI.',
        };
      });

      try {
        const result = await uploadImageFile(file, {
          signal: controller.signal,
          oneTime: access.oneTime,
          ttlHours: access.ttlHours,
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
            stagedFile: null,
            stagedPreviewUrl: null,
            progress: 100,
            previewUrl: nextPreviewUrl,
            upload: result,
            history: nextHistory,
            error: null,
            announcement: result.oneTime
              ? 'One-time image uploaded. Direct link and AI prompt are ready to copy.'
              : 'Image uploaded. Direct link and AI prompt are ready to copy.',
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

  const commitUpload = useCallback(
    async (finalFile?: File) => {
      const target = finalFile ?? state.stagedFile ?? lastFileRef.current;
      if (!target) return;
      await performUpload(target, state.source ?? lastSourceRef.current, {
        oneTime: state.oneTime,
        ttlHours: state.ttlHours,
      });
    },
    [performUpload, state.oneTime, state.source, state.stagedFile, state.ttlHours],
  );

  const startUpload = useCallback(
    async (
      file: File,
      source: 'paste' | 'drop' | 'file',
      accessOverride?: UploadAccessOptions,
    ) => {
      await performUpload(file, source, {
        oneTime: accessOverride?.oneTime ?? state.oneTime,
        ttlHours: accessOverride?.ttlHours ?? state.ttlHours,
      });
    },
    [performUpload, state.oneTime, state.ttlHours],
  );

  const cancelStaging = useCallback(() => {
    setState((prev) => {
      if (prev.stagedPreviewUrl && prev.stagedPreviewUrl !== prev.previewUrl) {
        revokeUrl(prev.stagedPreviewUrl);
      }
      return {
        ...prev,
        status: prev.upload ? 'success' : 'idle',
        pendingFile: null,
        stagedFile: null,
        stagedPreviewUrl: null,
        error: null,
        announcement: 'Cancelled local image staging.',
      };
    });
  }, [revokeUrl]);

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
      void performUpload(lastFileRef.current, lastSourceRef.current, {
        oneTime: lastAccessRef.current.oneTime ?? state.oneTime,
        ttlHours: lastAccessRef.current.ttlHours ?? state.ttlHours,
      });
    }
  }, [performUpload, state.oneTime, state.ttlHours]);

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
            announcement: 'Image was already deleted, consumed, or expired.',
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
    setState((prev) => {
      if (prev.stagedPreviewUrl && prev.stagedPreviewUrl !== prev.previewUrl) {
        revokeUrl(prev.stagedPreviewUrl);
      }
      return {
        ...prev,
        status: 'idle',
        progress: 0,
        pendingFile: null,
        stagedFile: null,
        stagedPreviewUrl: null,
        upload: null,
        previewUrl: null,
        error: null,
      };
    });
  }, [revokeUrl]);

  const reset = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    lastFileRef.current = null;
    setState((prev) => {
      if (prev.stagedPreviewUrl && prev.stagedPreviewUrl !== prev.previewUrl) {
        revokeUrl(prev.stagedPreviewUrl);
      }
      return {
        ...INITIAL_STATE,
        oneTime: prev.oneTime,
        ttlHours: prev.ttlHours,
        history: prev.history,
      };
    });
  }, [revokeUrl]);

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
    stageFile,
    commitUpload,
    cancelStaging,
    startUpload,
    setOneTime,
    setTtlHours,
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
