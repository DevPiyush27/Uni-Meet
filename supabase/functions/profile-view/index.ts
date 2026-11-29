import { z } from 'zod';
import { errorResponse, jsonResponse } from '../_shared/http.ts';
import { checkInteractionAllowed } from '../_shared/interaction-guard.ts';
import { buildHydratedProfileCard } from '../_shared/profile-card.ts';
import {
  createServiceClients,
  getServerConfig,
  handlePreflight,
  requireAuthenticatedUser,
} from '../_shared/server.ts';

const ProfileViewSchema = z.object({
  targetUserId: z.string().uuid().optional(),
});

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  try {
    const cfg = getServerConfig();
    const { admin } = createServiceClients(cfg);
    const authUser = await requireAuthenticatedUser(req, admin);
    if (authUser instanceof Response) return authUser;

    const rawBody = await req.json().catch(() => ({}));
    const parsed = ProfileViewSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      return errorResponse('INVALID_INPUT', 'Invalid targetUserId.', 400);
    }

    const targetId = parsed.data.targetUserId ?? authUser.userId;
    const isSelf = targetId === authUser.userId;

    if (!isSelf) {
      const allowed = await checkInteractionAllowed(admin, authUser.userId, targetId);
      if (!allowed) {
        return errorResponse('PROFILE_NOT_FOUND', 'Profile not found.', 404);
      }
    }

    const { data: viewerAccount } = await admin
      .from('accounts')
      .select('college_id')
      .eq('id', authUser.userId)
      .maybeSingle();

    const card = await buildHydratedProfileCard({
      admin,
      req,
      isLocalDev: cfg.isLocalDev,
      viewerCollegeId: (viewerAccount?.college_id as string | undefined) ?? '',
      targetUserId: targetId,
      includeUnapprovedPhotos: isSelf,
    });

    if (!card) {
      return errorResponse('PROFILE_NOT_FOUND', 'Profile not found.', 404);
    }

    return jsonResponse({ ok: true, profile: card });
  } catch (err) {
    console.error('profile-view error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to load profile.', 500);
  }
});
