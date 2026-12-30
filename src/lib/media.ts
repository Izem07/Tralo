export interface CompressedImage {
  blob: Blob;
  width: number;
  height: number;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('This image could not be read by your browser.'));
    image.src = url;
  });
}

/**
 * Downscales and re-encodes a photo on the client before it is stored in IndexedDB.
 * Longest edge is capped at 1600px and JPEG quality defaults to 0.82.
 */
export async function compressImage(
  file: File,
  options: { maxDimension?: number; quality?: number } = {},
): Promise<CompressedImage> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Only image files can be attached.');
  }
  const maxDimension = options.maxDimension ?? 1600;
  const quality = options.quality ?? 0.82;
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    const sourceWidth = image.naturalWidth || image.width;
    const sourceHeight = image.naturalHeight || image.height;
    if (!sourceWidth || !sourceHeight) throw new Error('This image has no readable dimensions.');
    const scale = Math.min(1, maxDimension / Math.max(sourceWidth, sourceHeight));
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image compression is not available in this browser.');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    // Flat canvas colour so transparent PNGs do not turn black when encoded as JPEG.
    context.fillStyle = '#0F1115';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error('Image compression failed.'))),
        'image/jpeg',
        quality,
      );
    });
    return { blob, width, height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function pickAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  for (const candidate of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(candidate)) return candidate;
    } catch {
      // Keep trying the next candidate.
    }
  }
  return '';
}
