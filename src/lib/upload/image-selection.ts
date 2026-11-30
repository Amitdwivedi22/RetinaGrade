import { formatFileSize, type UploadConfig } from "@/lib/upload/config";

export type LocalImagePreview = {
  url: string;
  filename: string;
  size: number;
  width: number;
  height: number;
};

export type ImageSelectionState = {
  preview: LocalImagePreview | null;
  checking: boolean;
  error: string | null;
  notice: string;
};

export const EMPTY_IMAGE_SELECTION: ImageSelectionState = {
  preview: null, checking: false, error: null, notice: "No image selected.",
};

export class ImageValidationError extends Error {}

export async function validateImageFile(file: File, config: UploadConfig): Promise<void> {
  if (file.size === 0) throw new ImageValidationError("This file is empty. Choose a JPEG or PNG image.");
  if (file.size > config.maxSizeBytes) throw new ImageValidationError(`Choose an image no larger than ${formatFileSize(config.maxSizeBytes)}.`);
  const extension = file.name.split(".").pop()?.toLowerCase();
  const extensionType = extension === "png" ? "image/png" : extension === "jpg" || extension === "jpeg" ? "image/jpeg" : null;
  if (!extensionType || (file.type && file.type !== extensionType)) {
    throw new ImageValidationError("Choose a JPEG (.jpg or .jpeg) or PNG (.png) image with a matching file type.");
  }
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
  const contentType = pngSignature.every((value, index) => bytes[index] === value) ? "image/png"
    : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 ? "image/jpeg" : null;
  if (contentType !== extensionType) throw new ImageValidationError("The file contents are not a matching JPEG or PNG image.");
}

export type ImagePreviewPlatform = {
  createObjectURL(file: File): string;
  revokeObjectURL(url: string): void;
  decode(url: string): Promise<{ width: number; height: number }>;
};

export const browserImagePlatform: ImagePreviewPlatform = {
  createObjectURL: (file) => URL.createObjectURL(file),
  revokeObjectURL: (url) => URL.revokeObjectURL(url),
  async decode(url) {
    const image = new window.Image();
    image.src = url;
    await image.decode();
    return { width: image.naturalWidth, height: image.naturalHeight };
  },
};

// Own every URL in one place so replacements, cancellation, and unmount cannot
// leave preview resources behind. No file or reference is sent or persisted.
export function createImageSelectionController(
  config: UploadConfig,
  platform: ImagePreviewPlatform,
  onChange: (state: ImageSelectionState) => void,
) {
  let state = { ...EMPTY_IMAGE_SELECTION };
  let generation = 0;
  let disposed = false;
  const urls = new Set<string>();

  function release(url: string) {
    if (urls.delete(url)) platform.revokeObjectURL(url);
  }
  function publish(next: ImageSelectionState) {
    state = next;
    onChange(next);
  }
  function releasePending() {
    for (const url of urls) if (url !== state.preview?.url) release(url);
  }

  return {
    async select(files: readonly File[]) {
      if (disposed || files.length === 0) return;
      const request = ++generation;
      releasePending();
      publish({ ...state, checking: true, error: null, notice: "Checking image for local preview…" });
      let candidate: string | null = null;
      try {
        if (files.length !== 1) throw new ImageValidationError("Choose one image at a time.");
        const file = files[0];
        await validateImageFile(file, config);
        if (disposed || request !== generation) return;
        candidate = platform.createObjectURL(file);
        urls.add(candidate);
        const dimensions = await platform.decode(candidate);
        if (disposed || request !== generation) { release(candidate); return; }
        if (!Number.isInteger(dimensions.width) || !Number.isInteger(dimensions.height) || dimensions.width <= 0 || dimensions.height <= 0) throw new ImageValidationError("This image has invalid dimensions.");
        const previous = state.preview?.url;
        publish({
          preview: { url: candidate, filename: file.name, size: file.size, ...dimensions },
          checking: false, error: null,
          notice: "Image ready for local preview. Nothing was uploaded, saved, or analyzed.",
        });
        if (previous) release(previous);
      } catch (error) {
        if (candidate) release(candidate);
        if (disposed || request !== generation) return;
        publish({ ...state, checking: false,
          error: error instanceof ImageValidationError ? error.message : "This image could not be read. Choose a valid JPEG or PNG.",
          notice: state.preview ? "Your previous local preview is unchanged." : "No image selected.",
        });
      }
    },
    remove() {
      if (disposed) return;
      ++generation;
      for (const url of urls) release(url);
      publish({ ...EMPTY_IMAGE_SELECTION, notice: "Image removed. Nothing was uploaded or saved." });
    },
    dispose() {
      disposed = true;
      ++generation;
      for (const url of urls) release(url);
    },
  };
}
