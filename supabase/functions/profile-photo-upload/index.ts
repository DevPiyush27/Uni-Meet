import { z } from 'zod';
import { errorResponse, jsonResponse } from '../_shared/http.ts';
import { MAX_IMAGE_BYTES, sanitizeUploadedImage } from '../_shared/image-sanitizer.ts';
import {
  createMediaModerationProvider,
  evaluateUploadModeration,
} from '../_shared/media-moderation.ts';
import {
  createServiceClients,
  enforceRateLimitBucket,
  getServerConfig,
  handlePreflight,
  requireAuthenticatedUser,
} from '../_shared/server.ts';

const UploadPhotoSchema = z.object({
  position: z.number().int().min(1).max(6),
  imageBase64: z.string().min(16).max(Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 128),
  devModerationHint: z
    .enum(['approve_single_face', 'reject_nsfw', 'no_face', 'multi_face'])
    .optional(),
});

function decodeBase64(b64: string): Uint8Array {
  const cleaned = b64.includes(',') ? b64.split(',').pop() ?? '' : b64;
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  try {
    const cfg = getServerConfig();
    const { admin } = createServiceClients(cfg);
    const authUser = await requireAuthenticatedUser(req, admin);
    if (authUser instanceof Response) return authUser;

    const rate = await enforceRateLimitBucket(
      admin,
      `photo_up:user:${authUser.userId}`,
      20,
      3600,
      1800
    );
    if (!rate.allowed) {
      return errorResponse('RATE_LIMITED', 'Too many photo uploads. Please wait.', 429, {
        retryAfterSeconds: rate.retryAfterSeconds,
      });
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = UploadPhotoSchema.safeParse(rawBody);
    if (!parsed.success) {
      return errorResponse('INVALID_INPUT', 'Valid photo slot (1-6) and image payload required.', 400);
    }

    const { data: account } = await admin
      .from('accounts')
      .select('status, is_verified, age_verified_at')
      .eq('id', authUser.userId)
      .maybeSingle();

    if (!account || !account.age_verified_at) {
      return errorResponse('PRECONDITION_FAILED', 'Complete email and 18+ verification first.', 400);
    }
    if (account.status === 'suspended' || account.status === 'age_blocked' || account.status === 'deleted') {
      return errorResponse('ACCOUNT_NOT_ELIGIBLE', 'Account is not eligible to upload photos.', 403);
    }

    let rawBytes: Uint8Array;
    try {
      rawBytes = decodeBase64(parsed.data.imageBase64);
    } catch {
      return errorResponse('INVALID_IMAGE', 'Invalid base64 image payload.', 400);
    }

    let sanitized;
    try {
      sanitized = sanitizeUploadedImage(rawBytes);
    } catch (err) {
      return errorResponse(
        'INVALID_IMAGE',
        err instanceof Error ? err.message : 'Unsupported or oversized image.',
        400
      );
    }

    const moderationProvider = createMediaModerationProvider(
      Deno.env.get('MEDIA_MODERATION_PROVIDER'),
      cfg.isLocalDev
    );
    const modResult = await moderationProvider.moderateUpload({
      imageBytes: sanitized.cleanBytes,
      position: parsed.data.position,
      devModerationHint: cfg.isLocalDev ? parsed.data.devModerationHint : undefined,
    });

    const evaluation = evaluateUploadModeration(parsed.data.position, modResult);
    if (!evaluation.accepted) {
      return errorResponse(evaluation.reasonCode, evaluation.message, 400);
    }

    const photoId = crypto.randomUUID();
    const storagePath = `${authUser.userId}/${photoId}.${sanitized.extension}`;

    const { error: storageErr } = await admin.storage
      .from('profile-photos')
      .upload(storagePath, sanitized.cleanBytes, {
        contentType: sanitized.mimeType,
        upsert: false,
      });

    if (storageErr) {
      return errorResponse('UPLOAD_FAILED', 'Unable to store sanitized photo.', 500);
    }

    const { data: priorSlot } = await admin
      .from('profile_photos')
      .select('id, storage_path')
      .eq('user_id', authUser.userId)
      .eq('position', parsed.data.position)
      .maybeSingle();

    const nowIso = new Date().toISOString();
    const { data: savedPhoto, error: dbErr } = await admin
      .from('profile_photos')
      .upsert(
        {
          id: photoId,
          user_id: authUser.userId,
          position: parsed.data.position,
          storage_path: storagePath,
          mime_type: sanitized.mimeType,
          byte_size: sanitized.cleanBytes.byteLength,
          exif_stripped: sanitized.exifStripped,
          moderation_status: modResult.status,
          face_count: modResult.faceCount,
          updated_at: nowIso,
        },
        { onConflict: 'user_id,position' }
      )
      .select('id, position, storage_path, mime_type, byte_size, exif_stripped, face_count')
      .single();

    if (dbErr || !savedPhoto) {
      await admin.storage.from('profile-photos').remove([storagePath]);
      return errorResponse('SAVE_FAILED', 'Unable to record photo metadata.', 500);
    }

    if (priorSlot?.storage_path && priorSlot.storage_path !== storagePath) {
      await admin.storage.from('profile-photos').remove([priorSlot.storage_path as string]);
    }

    // Revoke verified badge when an already-verified user replaces primary photo #1
    let badgeRevoked = false;
    if (parsed.data.position === 1 && priorSlot && account.is_verified) {
      badgeRevoked = true;
      await admin
        .from('accounts')
        .update({
          is_verified: false,
          status: 'pending_selfie',
          selfie_verified_at: null,
          updated_at: nowIso,
        })
        .eq('id', authUser.userId);

      await admin.from('audit_logs').insert({
        actor_id: authUser.userId,
        actor_role: 'system',
        action: 'primary_photo_changed_reverify_required',
        target_type: 'account',
        target_id: authUser.userId,
        metadata: { position: 1 },
      });
    }

    return jsonResponse({
      ok: true,
      photo: {
        id: savedPhoto.id,
        position: savedPhoto.position,
        mimeType: savedPhoto.mime_type,
        byteSize: savedPhoto.byte_size,
        exifStripped: savedPhoto.exif_stripped,
        faceCount: savedPhoto.face_count,
      },
      badgeRevoked,
    });
  } catch (err) {
    console.error('profile-photo-upload error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to upload photo.', 500);
  }
});
