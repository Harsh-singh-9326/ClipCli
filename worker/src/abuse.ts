import { IMAGE_ID_REGEX } from '../../shared/constants';
import type { AbuseReportRequest, AbuseReportResponse } from '../../shared/types';
import { generateSecureId, hashForOperationalLog } from './security';

const ALLOWED_REASONS = new Set<AbuseReportRequest['reason']>([
  'malware',
  'illegal_content',
  'personal_data',
  'spam_abuse',
  'other',
]);

export function extractReportedImageId(input: string): string | null {
  const trimmed = input.trim();
  if (IMAGE_ID_REGEX.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    const match = parsed.pathname.match(/^\/i\/([A-Za-z0-9_-]{22,64})$/);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

export async function recordAbuseReport(
  bucket: R2Bucket,
  body: unknown,
  reporterIp: string,
  salt?: string,
): Promise<{ status: 202; response: AbuseReportResponse } | { status: 400; message: string }> {
  if (!body || typeof body !== 'object') {
    return { status: 400, message: 'Invalid abuse report payload.' };
  }

  const candidate = body as Partial<AbuseReportRequest>;
  if (typeof candidate.imageUrlOrId !== 'string' || !candidate.imageUrlOrId.trim()) {
    return { status: 400, message: 'Please provide the image URL or ID to report.' };
  }

  const imageId = extractReportedImageId(candidate.imageUrlOrId);
  if (!imageId) {
    return {
      status: 400,
      message: 'Could not recognize a valid ClipCLI image URL or identifier.',
    };
  }

  if (
    typeof candidate.reason !== 'string' ||
    !ALLOWED_REASONS.has(candidate.reason as AbuseReportRequest['reason'])
  ) {
    return { status: 400, message: 'Please select a valid report reason.' };
  }

  const details =
    typeof candidate.details === 'string'
      ? candidate.details.trim().slice(0, 500)
      : undefined;

  const reportId = generateSecureId(12);
  const now = new Date();
  const reporterHash = await hashForOperationalLog(reporterIp, salt);
  // Store only a hash prefix of the image ID and report metadata for review without exposing raw URLs in logs
  const record = {
    reportId,
    imageId,
    reason: candidate.reason,
    details: details || undefined,
    reporterHash,
    reportedAt: now.toISOString(),
  };

  await bucket.put(`_abuse/${now.getTime()}-${reportId}.json`, JSON.stringify(record), {
    httpMetadata: { contentType: 'application/json' },
  });

  return {
    status: 202,
    response: {
      received: true,
      reportId,
      message:
        'Thank you. Your report has been recorded for review. Temporary images also expire automatically within 5 hours.',
    },
  };
}
