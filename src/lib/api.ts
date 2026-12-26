import type {
  AbuseReportRequest,
  AbuseReportResponse,
  ApiErrorBody,
  ApiErrorCode,
  DeleteResponse,
  UploadAccessOptions,
  UploadResponse,
} from '../../shared/types';

export class ApiClientError extends Error {
  readonly code: ApiErrorCode | 'NETWORK_ERROR' | 'ABORTED' | 'BACKEND_UNAVAILABLE';
  readonly status?: number;
  readonly retryAfterSeconds?: number;

  constructor(
    code: ApiErrorCode | 'NETWORK_ERROR' | 'ABORTED' | 'BACKEND_UNAVAILABLE',
    message: string,
    status?: number,
    retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface UploadProgressOptions extends UploadAccessOptions {
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

/**
 * Uploads an image file directly using XMLHttpRequest to provide accurate upload progress
 * and responsive cancellation.
 */
export function uploadImageFile(
  file: File,
  options: UploadProgressOptions = {},
): Promise<UploadResponse> {
  return new Promise((resolve, reject) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      reject(
        new ApiClientError(
          'NETWORK_ERROR',
          'You appear to be offline. Check your internet connection and retry.',
        ),
      );
      return;
    }

    const xhr = new XMLHttpRequest();
    const onAbort = () => {
      xhr.abort();
      reject(new ApiClientError('ABORTED', 'Upload cancelled.'));
    };

    if (options.signal) {
      if (options.signal.aborted) {
        reject(new ApiClientError('ABORTED', 'Upload cancelled.'));
        return;
      }
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    const cleanup = () => {
      options.signal?.removeEventListener('abort', onAbort);
    };

    xhr.open('POST', '/api/v1/images', true);
    xhr.responseType = 'text';
    xhr.timeout = 45_000;

    if (file.name) {
      // Strip non-ASCII chars for safe HTTP header transmission
      const headerSafeName = file.name.replace(/[^\x20-\x7E]/g, '_').slice(0, 120);
      if (headerSafeName) {
        xhr.setRequestHeader('X-Filename', headerSafeName);
      }
    }
    if (file.type) {
      xhr.setRequestHeader('Content-Type', file.type);
    } else {
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    }

    const oneTime = options.oneTime ?? true;
    xhr.setRequestHeader('X-One-Time', oneTime ? 'true' : 'false');
    if (options.ttlHours !== undefined) {
      xhr.setRequestHeader('X-TTL-Hours', String(options.ttlHours));
    }

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        const percent = Math.min(99, Math.round((event.loaded / event.total) * 100));
        options.onProgress?.(percent);
      }
    };

    xhr.onload = () => {
      cleanup();
      let parsed: unknown;
      try {
        parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        parsed = null;
      }

      if (xhr.status >= 200 && xhr.status < 300 && parsed && typeof parsed === 'object') {
        options.onProgress?.(100);
        resolve(parsed as UploadResponse);
        return;
      }

      const apiErr = (parsed as ApiErrorBody | null)?.error;
      if (apiErr) {
        reject(
          new ApiClientError(
            apiErr.code,
            apiErr.message,
            xhr.status,
            apiErr.retryAfterSeconds,
          ),
        );
        return;
      }

      if (xhr.status >= 500 || xhr.status === 0) {
        reject(
          new ApiClientError(
            'BACKEND_UNAVAILABLE',
            'ClipCLI backend is temporarily unavailable. Please try again in a moment.',
            xhr.status,
          ),
        );
        return;
      }

      reject(
        new ApiClientError(
          'INVALID_REQUEST',
          `Upload failed with status ${xhr.status}. Please retry.`,
          xhr.status,
        ),
      );
    };

    xhr.onerror = () => {
      cleanup();
      reject(
        new ApiClientError(
          'NETWORK_ERROR',
          'Network error while uploading. Check your connection and try again.',
        ),
      );
    };

    xhr.ontimeout = () => {
      cleanup();
      reject(
        new ApiClientError(
          'NETWORK_ERROR',
          'Upload timed out. Please check your connection and retry.',
        ),
      );
    };

    xhr.send(file);
  });
}

export async function deleteUploadedImage(
  id: string,
  deleteToken: string,
): Promise<DeleteResponse> {
  let response: Response;
  try {
    response = await fetch(`/api/v1/images/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: {
        'X-Delete-Token': deleteToken,
      },
    });
  } catch {
    throw new ApiClientError(
      'NETWORK_ERROR',
      'Unable to reach ClipCLI to delete this image. Check your network and try again.',
    );
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (response.ok && body && typeof body === 'object') {
    return body as DeleteResponse;
  }

  const apiErr = (body as ApiErrorBody | null)?.error;
  throw new ApiClientError(
    apiErr?.code ?? 'BACKEND_UNAVAILABLE',
    apiErr?.message ?? 'Could not delete the image right now.',
    response.status,
    apiErr?.retryAfterSeconds,
  );
}

export async function submitAbuseReport(
  payload: AbuseReportRequest,
): Promise<AbuseReportResponse> {
  const response = await fetch('/api/v1/abuse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const body = (await response.json().catch(() => null)) as
    | AbuseReportResponse
    | ApiErrorBody
    | null;

  if (response.ok && body && 'received' in body) {
    return body;
  }

  const err = body && 'error' in body ? body.error : undefined;
  throw new ApiClientError(
    err?.code ?? 'INVALID_REQUEST',
    err?.message ?? 'Unable to submit abuse report.',
    response.status,
    err?.retryAfterSeconds,
  );
}
