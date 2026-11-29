import assert from "node:assert/strict";
import test from "node:test";
import { MAX_IMAGE_BYTES, sanitizeUploadedImage } from "../../supabase/functions/_shared/image-sanitizer.ts";
import { evaluateUploadModeration } from "../../supabase/functions/_shared/media-moderation.ts";
import { containsExactGpsCoordinates, validateProfileRules } from "../../supabase/functions/_shared/profile-policy.ts";

function buildSyntheticJpegWithExif() {
  // SOI + APP0 (JFIF) + APP1 (EXIF GPS payload) + COM (Comment) + SOS + payload + EOI
  const exifPayload = new TextEncoder().encode("Exif\0\0GPS_18.5204_73.8567");
  const app1Len = 2 + exifPayload.length;
  const comPayload = new TextEncoder().encode("SecretCameraComment");
  const comLen = 2 + comPayload.length;

  return new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x06, 0x4a, 0x46, 0x49, 0x46, // APP0 minimal
    0xff, 0xe1, (app1Len >> 8) & 0xff, app1Len & 0xff, ...exifPayload, // APP1 EXIF
    0xff, 0xfe, (comLen >> 8) & 0xff, comLen & 0xff, ...comPayload, // COM
    0xff, 0xda, 0x00, 0x04, 0x01, 0x02, 0xaa, 0xbb, 0xff, 0xd9, // SOS + image + EOI
  ]);
}

function buildSyntheticPngWithMetadata() {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const makeChunk = (type, data) => {
    const len = data.length;
    const out = new Uint8Array(12 + len);
    out[0] = (len >>> 24) & 0xff;
    out[1] = (len >>> 16) & 0xff;
    out[2] = (len >>> 8) & 0xff;
    out[3] = len & 0xff;
    out[4] = type.charCodeAt(0);
    out[5] = type.charCodeAt(1);
    out[6] = type.charCodeAt(2);
    out[7] = type.charCodeAt(3);
    out.set(data, 8);
    return out;
  };

  const ihdr = makeChunk("IHDR", new Uint8Array(13));
  const textChunk = makeChunk("tEXt", new TextEncoder().encode("Location\0GPS18.52,73.85"));
  const exifChunk = makeChunk("eXIf", new TextEncoder().encode("MM\0*FakeExif"));
  const idat = makeChunk("IDAT", new Uint8Array([1, 2, 3, 4]));
  const iend = makeChunk("IEND", new Uint8Array(0));

  const merged = new Uint8Array(sig.length + ihdr.length + textChunk.length + exifChunk.length + idat.length + iend.length);
  let pos = 0;
  for (const part of [new Uint8Array(sig), ihdr, textChunk, exifChunk, idat, iend]) {
    merged.set(part, pos);
    pos += part.length;
  }
  return merged;
}

function buildSyntheticWebpWithExif() {
  const vp8xPayload = new Uint8Array([0x0c, 0, 0, 0, 10, 0, 0, 10, 0, 0]); // flags=EXIF(0x08)|XMP(0x04)
  const exifPayload = new TextEncoder().encode("GPS_DATA_123456"); // 15 bytes -> odd, needs 1 pad byte
  const vp8Payload = new Uint8Array([0x11, 0x22, 0x33, 0x44]);

  const makeChunk = (fourCC, payload) => {
    const pad = payload.length % 2;
    const out = new Uint8Array(8 + payload.length + pad);
    for (let i = 0; i < 4; i++) out[i] = fourCC.charCodeAt(i);
    out[4] = payload.length & 0xff;
    out[5] = (payload.length >>> 8) & 0xff;
    out[6] = (payload.length >>> 16) & 0xff;
    out[7] = (payload.length >>> 24) & 0xff;
    out.set(payload, 8);
    return out;
  };

  const c1 = makeChunk("VP8X", vp8xPayload);
  const c2 = makeChunk("EXIF", exifPayload);
  const c3 = makeChunk("VP8 ", vp8Payload);
  const bodySize = c1.length + c2.length + c3.length;
  const riffSize = 4 + bodySize;

  const out = new Uint8Array(12 + bodySize);
  out.set(new TextEncoder().encode("RIFF"), 0);
  out[4] = riffSize & 0xff;
  out[5] = (riffSize >>> 8) & 0xff;
  out[6] = (riffSize >>> 16) & 0xff;
  out[7] = (riffSize >>> 24) & 0xff;
  out.set(new TextEncoder().encode("WEBP"), 8);
  out.set(c1, 12);
  out.set(c2, 12 + c1.length);
  out.set(c3, 12 + c1.length + c2.length);
  return out;
}

test("Abuse (Media): strips EXIF/GPS/COM from JPEG, PNG, and WebP while keeping image intact", () => {
  const cleanJpg = sanitizeUploadedImage(buildSyntheticJpegWithExif());
  assert.equal(cleanJpg.mimeType, "image/jpeg");
  assert.equal(cleanJpg.exifStripped, true);
  assert.equal(new TextDecoder().decode(cleanJpg.cleanBytes).includes("GPS_18.5204"), false);
  assert.equal(new TextDecoder().decode(cleanJpg.cleanBytes).includes("SecretCameraComment"), false);
  assert.equal(cleanJpg.cleanBytes[0], 0xff);
  assert.equal(cleanJpg.cleanBytes[1], 0xd8);

  const cleanPng = sanitizeUploadedImage(buildSyntheticPngWithMetadata());
  assert.equal(cleanPng.mimeType, "image/png");
  const pngText = new TextDecoder().decode(cleanPng.cleanBytes);
  assert.equal(pngText.includes("GPS18.52"), false);
  assert.equal(pngText.includes("FakeExif"), false);
  assert.equal(pngText.includes("IHDR"), true);
  assert.equal(pngText.includes("IEND"), true);

  const cleanWebp = sanitizeUploadedImage(buildSyntheticWebpWithExif());
  assert.equal(cleanWebp.mimeType, "image/webp");
  const webpText = new TextDecoder().decode(cleanWebp.cleanBytes);
  assert.equal(webpText.includes("GPS_DATA_123456"), false);
  // VP8X EXIF/XMP flags (0x0c) cleared at byte index 20 (12 header + 8 chunk header)
  assert.equal(cleanWebp.cleanBytes[20] & 0x0c, 0);
});

test("Abuse (Media): rejects SVG/executables, empty payloads, and oversized >5MiB files", () => {
  assert.throws(
    () => sanitizeUploadedImage(new TextEncoder().encode("<svg><script>alert(1)</script></svg>")),
    /Unsupported or unsafe file type/
  );
  assert.throws(() => sanitizeUploadedImage(new Uint8Array(0)), /between 1 byte and 5 MiB/);
  assert.throws(() => sanitizeUploadedImage(new Uint8Array(MAX_IMAGE_BYTES + 1)), /between 1 byte and 5 MiB/);
});

test("Abuse (Moderation): blocks NSFW uploads and enforces exact 1 face on photo #1 only", () => {
  assert.equal(
    evaluateUploadModeration(2, { status: "rejected", faceCount: 1, reason: "unsafe_content" }).reasonCode,
    "MODERATION_REJECTED"
  );
  assert.equal(
    evaluateUploadModeration(1, { status: "approved", faceCount: 0, reason: "ok" }).reasonCode,
    "PRIMARY_PHOTO_FACE_REQUIRED"
  );
  assert.equal(
    evaluateUploadModeration(1, { status: "approved", faceCount: 2, reason: "ok" }).reasonCode,
    "PRIMARY_PHOTO_FACE_REQUIRED"
  );
  assert.equal(
    evaluateUploadModeration(1, { status: "approved", faceCount: 1, reason: "ok" }).accepted,
    true
  );
  assert.equal(
    evaluateUploadModeration(3, { status: "approved", faceCount: 0, reason: "ok" }).accepted,
    true
  );
});

test("Abuse (Profile): blocks GPS coordinates, enforces 5-8 interests, 3 prompts, and photo completion gate", () => {
  assert.equal(containsExactGpsCoordinates("18.5204, 73.8567"), true);
  assert.equal(containsExactGpsCoordinates("Viman Nagar, Pune"), false);

  const gpsAttempt = validateProfileRules({
    interestIds: ["a", "b", "c", "d", "e"],
    promptAnswers: [
      { promptId: "p1", position: 1, answer: "hi" },
      { promptId: "p2", position: 2, answer: "hello" },
      { promptId: "p3", position: 3, answer: "hey" },
    ],
    city: "Pune",
    cityArea: "18.5204, 73.8567",
    approvedPhotoCount: 3,
    hasApprovedPrimaryPhotoWithOneFace: true,
  });
  assert.equal(gpsAttempt.ok, false);
  assert.equal(gpsAttempt.reasonCode, "EXACT_LOCATION_FORBIDDEN");

  const validButOnlyTwoPhotos = validateProfileRules({
    interestIds: ["a", "b", "c", "d", "e"],
    promptAnswers: [
      { promptId: "p1", position: 1, answer: "hi" },
      { promptId: "p2", position: 2, answer: "hello" },
      { promptId: "p3", position: 3, answer: "hey" },
    ],
    city: "Pune",
    cityArea: "Loni Kalbhor",
    approvedPhotoCount: 2,
    hasApprovedPrimaryPhotoWithOneFace: true,
  });
  assert.equal(validButOnlyTwoPhotos.ok, true);
  assert.equal(validButOnlyTwoPhotos.isComplete, false);
});
