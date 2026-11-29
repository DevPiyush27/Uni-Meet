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

const MatchActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list') }),
  z.object({
    action: z.literal('unmatch'),
    matchId: z.string().uuid(),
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

    const rawBody = await req.json().catch(() => ({ action: 'list' }));
    const parsed = MatchActionSchema.safeParse(rawBody ?? { action: 'list' });
    if (!parsed.success) {
      return errorResponse('INVALID_INPUT', 'Invalid match request.', 400);
    }

    if (parsed.data.action === 'unmatch') {
      const { data: match } = await admin
        .from('matches')
        .select('id, user_low, user_high, status')
        .eq('id', parsed.data.matchId)
        .maybeSingle();

      if (
        !match ||
        (match.user_low !== authUser.userId && match.user_high !== authUser.userId)
      ) {
        return errorResponse('MATCH_NOT_FOUND', 'Match not found.', 404);
      }

      await admin
        .from('matches')
        .update({
          status: 'unmatched',
          unmatched_by: authUser.userId,
          unmatched_at: new Date().toISOString(),
        })
        .eq('id', match.id);

      return jsonResponse({ ok: true, status: 'unmatched' });
    }

    const [{ data: viewerAccount }, { data: matchRows }] = await Promise.all([
      admin.from('accounts').select('college_id').eq('id', authUser.userId).maybeSingle(),
      admin
        .from('matches')
        .select('id, user_low, user_high, origin, created_at')
        .eq('status', 'active')
        .or(`user_low.eq.${authUser.userId},user_high.eq.${authUser.userId}`)
        .order('created_at', { ascending: false }),
    ]);

    const viewerCollegeId = (viewerAccount?.college_id as string | undefined) ?? '';
    const matches = [];

    for (const m of matchRows ?? []) {
      const otherId =
        m.user_low === authUser.userId ? (m.user_high as string) : (m.user_low as string);
      const allowed = await checkInteractionAllowed(admin, authUser.userId, otherId);
      if (!allowed) continue;

      const card = await buildHydratedProfileCard({
        admin,
        req,
        isLocalDev: cfg.isLocalDev,
        viewerCollegeId,
        targetUserId: otherId,
      });
      if (!card) continue;

      matches.push({
        matchId: m.id,
        origin: m.origin,
        createdAt: m.created_at,
        profile: card,
      });
    }

    return jsonResponse({ ok: true, matches });
  } catch (err) {
    console.error('match-list error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to load matches.', 500);
  }
});
