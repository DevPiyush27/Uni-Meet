export type SupportedImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export interface SanitizedImageResult {
  readonly mimeType: SupportedImageMime;
  readonly extension: 'jpg' | 'png' | 'webp';
  readonly cleanBytes: Uint8Array;
  readonly exifStripped: true;
}

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MiB

function detectImageMime(bytes: Uint8Array): SupportedImageMime | null {
  if (bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  const chunks: Uint8Array[] = [bytes.slice(0, 2)]; // SOI (FF D8)
  let offset = 2;

  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) {
      throw new Error('Malformed JPEG marker stream.');
    }

    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.length) break;

    const marker = bytes[offset]!;
    offset += 1;

    // EOI (0xD9) or SOS (0xDA -> entropy coded stream runs until end)
    if (marker === 0xd9) {
      chunks.push(new Uint8Array([0xff, 0xd9]));
      break;
    }
    if (marker === 0xda) {
      chunks.push(new Uint8Array([0xff, 0xda]));
      chunks.push(bytes.slice(offset));
      break;
    }

    // Standalone markers without length
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      chunks.push(new Uint8Array([0xff, marker]));
      continue;
    }

    if (offset + 2 > bytes.length) {
      throw new Error('Truncated JPEG segment length.');
    }

    const segmentLen = ((bytes[offset]! << 8) | bytes[offset + 1]!) >>> 0;
    if (segmentLen < 2 || offset + segmentLen > bytes.length) {
      throw new Error('Invalid JPEG segment length.');
    }

    // Strip APP1..APP15 (0xE1..0xEF: EXIF, XMP, IPTC, Adobe) and COM (0xFE)
    const shouldStrip = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!shouldStrip) {
      chunks.push(new Uint8Array([0xff, marker]));
      chunks.push(bytes.slice(offset, offset + segmentLen));
    }

    offset += segmentLen;
  }

  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}

const PNG_KEEP_CHUNKS = new Set([
  'IHDR',
  'PLTE',
  'IDAT',
  'IEND',
  'sRGB',
  'gAMA',
  'cHRM',
  'iCCP',
  'tRNS',
  'bKGD',
]);

function readUint32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset]! << 24) |
      (buf[offset + 1]! << 16) |
      (buf[offset + 2]! << 8) |
      buf[offset + 3]!) >>>
    0
  );
}

function readUint32LE(buf: Uint8Array, offset: number): number {
  return (
    (buf[offset]! |
      (buf[offset + 1]! << 8) |
      (buf[offset + 2]! << 16) |
      (buf[offset + 3]! << 24)) >>>
    0
  );
}

function stripPngMetadata(bytes: Uint8Array): Uint8Array {
  const chunks: Uint8Array[] = [bytes.slice(0, 8)];
  let offset = 8;

  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) {
      throw new Error('Truncated PNG chunk.');
    }
    const len = readUint32BE(bytes, offset);
    const totalChunkLen = 12 + len;
    if (offset + totalChunkLen > bytes.length) {
      throw new Error('Invalid PNG chunk length.');
    }

    const type = String.fromCharCode(
      bytes[offset + 4]!,
      bytes[offset + 5]!,
      bytes[offset + 6]!,
      bytes[offset + 7]!
    );

    if (PNG_KEEP_CHUNKS.has(type)) {
      chunks.push(bytes.slice(offset, offset + totalChunkLen));
    }
    offset += totalChunkLen;
    if (type === 'IEND') break;
  }

  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function stripWebpMetadata(bytes: Uint8Array): Uint8Array {
  const chunks: Uint8Array[] = [];
  let offset = 12;

  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) {
      throw new Error('Truncated WebP chunk.');
    }
    const fourCC = String.fromCharCode(
      bytes[offset]!,
      bytes[offset + 1]!,
      bytes[offset + 2]!,
      bytes[offset + 3]!
    );
    const payloadSize = readUint32LE(bytes, offset + 4);
    const paddedPayloadSize = payloadSize + (payloadSize % 2);
    const totalChunkLen = 8 + paddedPayloadSize;
    if (offset + totalChunkLen > bytes.length) {
      throw new Error('Invalid WebP chunk length.');
    }

    if (fourCC !== 'EXIF' && fourCC !== 'XMP ') {
      const slice = bytes.slice(offset, offset + totalChunkLen);
      // Clear EXIF (bit 3 = 0x08) and XMP (bit 2 = 0x04) flags inside VP8X header if present
      if (fourCC === 'VP8X' && payloadSize >= 1) {
        slice[8] = slice[8]! & ~0x0c;
      }
      chunks.push(slice);
    }

    offset += totalChunkLen;
  }

  const bodyLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(12 + bodyLen);
  out.set(bytes.slice(0, 12), 0);

  const riffSize = 4 + bodyLen;
  out[4] = riffSize & 0xff;
  out[5] = (riffSize >>> 8) & 0xff;
  out[6] = (riffSize >>> 16) & 0xff;
  out[7] = (riffSize >>> 24) & 0xff;

  let pos = 12;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/**
 * Validates image magic bytes, enforces size caps, and strips EXIF/XMP/comment metadata server-side.
 */
export function sanitizeUploadedImage(bytes: Uint8Array): SanitizedImageResult {
  if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) {
    throw new Error('Image size must be between 1 byte and 5 MiB.');
  }

  const mimeType = detectImageMime(bytes);
  if (!mimeType) {
    throw new Error('Unsupported or unsafe file type. Only JPEG, PNG, and WebP images are allowed.');
  }

  if (mimeType === 'image/jpeg') {
    return {
      mimeType,
      extension: 'jpg',
      cleanBytes: stripJpegMetadata(bytes),
      exifStripped: true,
    };
  }

  if (mimeType === 'image/png') {
    return {
      mimeType,
      extension: 'png',
      cleanBytes: stripPngMetadata(bytes),
      exifStripped: true,
    };
  }

  return {
    mimeType,
    extension: 'webp',
    cleanBytes: stripWebpMetadata(bytes),
    exifStripped: true,
  };
}
