import { z } from 'zod';
import { errorResponse, jsonResponse } from '../_shared/http.ts';
import { checkInteractionAllowed } from '../_shared/interaction-guard.ts';
import { dispatchUserNotification } from '../_shared/notifications.ts';
import {
  createServiceClients,
  enforceRateLimitBucket,
  getServerConfig,
  handlePreflight,
  requireAuthenticatedUser,
} from '../_shared/server.ts';
import { moderateShortUserText } from '../_shared/text-moderation.ts';

const LikeActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('like'),
    recipientId: z.string().uuid(),
    targetType: z.enum(['photo', 'prompt']),
    targetPhotoId: z.string().uuid().optional(),
    targetPromptId: z.string().regex(/^[a-z0-9_]+$/).optional(),
    comment: z.string().max(300).nullable().optional(),
    idempotencyKey: z.string().min(8).max(128),
  }),
  z.object({
    action: z.literal('pass'),
    recipientId: z.string().uuid(),
  }),
  z.object({
    action: z.literal('withdraw'),
    recipientId: z.string().uuid(),
  }),
]);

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
      `like_act:user:${authUser.userId}`,
      60,
      3600,
      900
    );
    if (!rate.allowed) {
      return errorResponse('RATE_LIMITED', 'Too many actions. Please wait.', 429, {
        retryAfterSeconds: rate.retryAfterSeconds,
      });
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = LikeActionSchema.safeParse(rawBody);
    if (!parsed.success) {
      return errorResponse('INVALID_INPUT', 'Invalid like request payload.', 400);
    }

    if (parsed.data.recipientId === authUser.userId) {
      return errorResponse('INVALID_TARGET', 'Cannot interact with your own profile.', 400);
    }

    if (parsed.data.action === 'pass') {
      await admin
        .from('drop_items')
        .update({ decision: 'passed', decided_at: new Date().toISOString() })
        .eq('viewer_id', authUser.userId)
        .eq('candidate_id', parsed.data.recipientId)
        .eq('decision', 'pending');

      return jsonResponse({ ok: true, status: 'passed' });
    }

    if (parsed.data.action === 'withdraw') {
      const { data: updated } = await admin
        .from('likes')
        .update({ status: 'withdrawn', updated_at: new Date().toISOString() })
        .eq('sender_id', authUser.userId)
        .eq('recipient_id', parsed.data.recipientId)
        .eq('status', 'active')
        .select('id')
        .maybeSingle();

      if (!updated) {
        return errorResponse('CANNOT_WITHDRAW', 'No active pending like to withdraw.', 400);
      }
      return jsonResponse({ ok: true, status: 'withdrawn' });
    }

    // Validate photo/prompt target integrity
    if (parsed.data.targetType === 'photo' && !parsed.data.targetPhotoId) {
      return errorResponse('INVALID_INPUT', 'targetPhotoId is required for photo likes.', 400);
    }
    if (parsed.data.targetType === 'prompt' && !parsed.data.targetPromptId) {
      return errorResponse('INVALID_INPUT', 'targetPromptId is required for prompt likes.', 400);
    }

    const textCheck = moderateShortUserText(parsed.data.comment);
    if (!textCheck.ok) {
      return errorResponse(textCheck.reasonCode, textCheck.message, 400);
    }

    // Idempotency replay check
    const { data: existingIdempotent } = await admin
      .from('likes')
      .select('id, status')
      .eq('sender_id', authUser.userId)
      .eq('idempotency_key', parsed.data.idempotencyKey)
      .maybeSingle();

    if (existingIdempotent) {
      return jsonResponse({
        ok: true,
        status: existingIdempotent.status,
        isMatch: existingIdempotent.status === 'matched',
      });
    }

    const allowed = await checkInteractionAllowed(
      admin,
      authUser.userId,
      parsed.data.recipientId
    );
    if (!allowed) {
      return errorResponse('PROFILE_UNAVAILABLE', 'Profile is unavailable.', 404);
    }

    // Verify target photo or prompt actually belongs to recipient
    if (parsed.data.targetType === 'photo') {
      const { data: photoRow } = await admin
        .from('profile_photos')
        .select('id')
        .eq('id', parsed.data.targetPhotoId!)
        .eq('user_id', parsed.data.recipientId)
        .eq('moderation_status', 'approved')
        .maybeSingle();
      if (!photoRow) {
        return errorResponse('INVALID_TARGET', 'Target photo not found.', 404);
      }
    } else {
      const { data: promptRow } = await admin
        .from('profile_prompts')
        .select('id')
        .eq('prompt_id', parsed.data.targetPromptId!)
        .eq('user_id', parsed.data.recipientId)
        .maybeSingle();
      if (!promptRow) {
        return errorResponse('INVALID_TARGET', 'Target prompt not found.', 404);
      }
    }

    const nowIso = new Date().toISOString();
    const { error: likeErr } = await admin.from('likes').upsert(
      {
        sender_id: authUser.userId,
        recipient_id: parsed.data.recipientId,
        target_type: parsed.data.targetType,
        target_photo_id: parsed.data.targetType === 'photo' ? parsed.data.targetPhotoId : null,
        target_prompt_id: parsed.data.targetType === 'prompt' ? parsed.data.targetPromptId : null,
        comment: parsed.data.comment?.trim() || null,
        status: 'active',
        idempotency_key: parsed.data.idempotencyKey,
        updated_at: nowIso,
      },
      { onConflict: 'sender_id,recipient_id' }
    );

    if (likeErr) {
      return errorResponse('SAVE_FAILED', 'Unable to send like.', 500);
    }

    await admin
      .from('drop_items')
      .update({ decision: 'liked', decided_at: nowIso })
      .eq('viewer_id', authUser.userId)
      .eq('candidate_id', parsed.data.recipientId)
      .eq('decision', 'pending');

    // Check reciprocal active like -> atomic match creation
    const { data: reciprocal } = await admin
      .from('likes')
      .select('id')
      .eq('sender_id', parsed.data.recipientId)
      .eq('recipient_id', authUser.userId)
      .eq('status', 'active')
      .maybeSingle();

    if (!reciprocal) {
      return jsonResponse({ ok: true, status: 'active', isMatch: false });
    }

    const { data: matchRows, error: matchErr } = await admin.rpc('create_match_atomic', {
      p_user_a: authUser.userId,
      p_user_b: parsed.data.recipientId,
      p_origin: 'like',
    });

    if (matchErr || !matchRows?.[0]?.match_id) {
      return errorResponse('MATCH_FAILED', 'Unable to finalize match.', 500);
    }

    await admin
      .from('likes')
      .update({ status: 'matched', updated_at: nowIso })
      .or(
        `and(sender_id.eq.${authUser.userId},recipient_id.eq.${parsed.data.recipientId}),and(sender_id.eq.${parsed.data.recipientId},recipient_id.eq.${authUser.userId})`
      );

    const matchId = matchRows[0].match_id as string;
    await Promise.all([
      dispatchUserNotification({
        admin,
        userId: authUser.userId,
        kind: 'new_match',
        actorUserId: parsed.data.recipientId,
        matchId,
        title: "It's a match on Uni-Meet!",
        body: 'You matched via Weekly Drop. Open Matches to say hello.',
        routeUrl: `/chat/${matchId}`,
      }),
      dispatchUserNotification({
        admin,
        userId: parsed.data.recipientId,
        kind: 'new_match',
        actorUserId: authUser.userId,
        matchId,
        title: "It's a match on Uni-Meet!",
        body: 'Someone from your Weekly Drop liked you back.',
        routeUrl: `/chat/${matchId}`,
      }),
    ]);

    return jsonResponse({
      ok: true,
      status: 'matched',
      isMatch: true,
      matchId,
    });
  } catch (err) {
    console.error('like-send error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to process like.', 500);
  }
});
