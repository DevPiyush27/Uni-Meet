import { z } from 'zod';
import { errorResponse, jsonResponse } from '../_shared/http.ts';
import { checkInteractionAllowed } from '../_shared/interaction-guard.ts';
import {
  createServiceClients,
  enforceRateLimitBucket,
  getServerConfig,
  handlePreflight,
  normalizeSignedStorageUrl,
  requireAuthenticatedUser,
} from '../_shared/server.ts';

const PhotoUrlRequestSchema = z.object({
  photoId: z.string().uuid(),
});

const SIGNED_URL_EXPIRY_SECONDS = 120;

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
      `photo_url:user:${authUser.userId}`,
      180,
      600,
      600
    );
    if (!rate.allowed) {
      return errorResponse('RATE_LIMITED', 'Too many photo requests.', 429, {
        retryAfterSeconds: rate.retryAfterSeconds,
      });
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = PhotoUrlRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return errorResponse('INVALID_INPUT', 'Valid photoId is required.', 400);
    }

    const { data: photo } = await admin
      .from('profile_photos')
      .select('id, user_id, storage_path, moderation_status')
      .eq('id', parsed.data.photoId)
      .maybeSingle();

    if (!photo) {
      return errorResponse('PHOTO_UNAVAILABLE', 'Photo is unavailable.', 404);
    }

    const isOwner = photo.user_id === authUser.userId;
    if (!isOwner) {
      if (photo.moderation_status !== 'approved') {
        return errorResponse('PHOTO_UNAVAILABLE', 'Photo is unavailable.', 404);
      }

      const allowed = await checkInteractionAllowed(
        admin,
        authUser.userId,
        photo.user_id as string
      );
      if (!allowed) {
        return errorResponse('PHOTO_UNAVAILABLE', 'Photo is unavailable.', 404);
      }
    }

    const { data: signed, error: signErr } = await admin.storage
      .from('profile-photos')
      .createSignedUrl(photo.storage_path as string, SIGNED_URL_EXPIRY_SECONDS);

    if (signErr || !signed?.signedUrl) {
      return errorResponse('SIGN_FAILED', 'Unable to issue signed URL.', 500);
    }

    return jsonResponse({
      ok: true,
      signedUrl: normalizeSignedStorageUrl(signed.signedUrl, req, cfg.isLocalDev),
      expiresInSeconds: SIGNED_URL_EXPIRY_SECONDS,
    });
  } catch (err) {
    console.error('profile-photo-url error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to authorize photo access.', 500);
  }
});
