import { z } from 'zod';
import { errorResponse, jsonResponse } from '../_shared/http.ts';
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

      const [{ data: viewerAccount }, { data: targetAccount }, { data: targetProfile }] =
        await Promise.all([
          admin
            .from('accounts')
            .select('is_verified, status')
            .eq('id', authUser.userId)
            .maybeSingle(),
          admin
            .from('accounts')
            .select('is_verified, status')
            .eq('id', photo.user_id)
            .maybeSingle(),
          admin
            .from('profiles')
            .select('is_complete, is_paused')
            .eq('user_id', photo.user_id)
            .maybeSingle(),
        ]);

      // Multi-university visibility: any verified active viewer can view any verified active profile photo
      // (no same college_id restriction; Phase 3/4 block & stealth checks plug in here).
      const authorized =
        viewerAccount?.is_verified === true &&
        viewerAccount?.status === 'verified' &&
        targetAccount?.is_verified === true &&
        targetAccount?.status === 'verified' &&
        targetProfile?.is_complete === true &&
        targetProfile?.is_paused === false;

      if (!authorized) {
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
