import type { SupportedMimeType, TtlHours } from './constants';

export type ApiErrorCode =
  | 'INVALID_FILE_TYPE'
  | 'FILE_TOO_LARGE'
  | 'MALFORMED_IMAGE'
  | 'DIMENSIONS_EXCEEDED'
  | 'EMPTY_BODY'
  | 'RATE_LIMITED'
  | 'UPLOADS_DISABLED'
  | 'STORAGE_LIMIT_REACHED'
  | 'NOT_FOUND'
  | 'IMAGE_EXPIRED'
  | 'IMAGE_CONSUMED'
  | 'UNAUTHORIZED'
  | 'INVALID_REQUEST'
  | 'INTERNAL_ERROR';

export interface ApiErrorBody {
  error: {
    code: ApiErrorCode;
    message: string;
    retryAfterSeconds?: number;
  };
}

export interface UploadAccessOptions {
  oneTime?: boolean;
  ttlHours?: TtlHours;
}

export interface UploadResponse {
  id: string;
  url: string;
  filename: string;
  mimeType: SupportedMimeType;
  size: number;
  width: number;
  height: number;
  createdAt: string;
  expiresAt: string;
  deleteToken: string;
  metadataStripped: boolean;
  oneTime: boolean;
  ttlHours: TtlHours;
}

export interface DeleteResponse {
  deleted: true;
  id: string;
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: 'clipcli';
  version: string;
  environment: string;
  uploadsEnabled: boolean;
  maxFileBytes: number;
  ttlSeconds: number;
  timestamp: string;
}

export interface AbuseReportRequest {
  imageUrlOrId: string;
  reason: 'malware' | 'illegal_content' | 'personal_data' | 'spam_abuse' | 'other';
  details?: string;
}

export interface AbuseReportResponse {
  received: true;
  reportId: string;
  message: string;
}
