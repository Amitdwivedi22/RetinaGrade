export type UploadConfig = { readonly maxSizeBytes: number };

// The server enforces the same input byte limit.
export const UPLOAD_CONFIG: UploadConfig = Object.freeze({ maxSizeBytes: 10 * 1024 * 1024 });
export const IMAGE_LIMITS = Object.freeze({ maxDimension: 8192, maxPixels: 25_000_000, maxStoredBytes: 128 * 1024 * 1024, concurrentUploads: 2, timeoutMs: 60_000 });
export const IMAGE_ACCEPT = ".jpg,.jpeg,.png,image/jpeg,image/png";

export function formatFileSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${Number((bytes / (1024 * 1024)).toFixed(2))} MiB`
    : `${Number((bytes / 1024).toFixed(1))} KiB`;
}
