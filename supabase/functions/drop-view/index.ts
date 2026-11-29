import { z } from 'zod';
import { getIstWeekKey } from '../_shared/drop-scoring.ts';
import { errorResponse, jsonResponse } from '../_shared/http.ts';
import { checkInteractionAllowed } from '../_shared/interaction-guard.ts';
import { buildHydratedProfileCard } from '../_shared/profile-card.ts';
import {
  createServiceClients,
  getServerConfig,
  handlePreflight,
  requireAuthenticatedUser,
} from '../_shared/server.ts';

const DropViewSchema = z.object({
  weekKey: z.string().regex(/^\d{4}-W\d{2}$/).optional(),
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
    const parsed = DropViewSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      return errorResponse('INVALID_INPUT', 'Invalid weekKey.', 400);
    }

    const weekKey = parsed.data.weekKey ?? getIstWeekKey();

    const [{ data: viewerAccount }, { data: dropItems }] = await Promise.all([
      admin.from('accounts').select('college_id').eq('id', authUser.userId).maybeSingle(),
      admin
        .from('drop_items')
        .select('id, candidate_id, rank_order, match_reasons, decision')
        .eq('viewer_id', authUser.userId)
        .eq('week_key', weekKey)
        .eq('decision', 'pending')
        .order('rank_order'),
    ]);

    const viewerCollegeId = (viewerAccount?.college_id as string | undefined) ?? '';
    const visibleItems = [];

    for (const item of dropItems ?? []) {
      const allowed = await checkInteractionAllowed(
        admin,
        authUser.userId,
        item.candidate_id as string
      );
      if (!allowed) continue;

      const card = await buildHydratedProfileCard({
        admin,
        req,
        isLocalDev: cfg.isLocalDev,
        viewerCollegeId,
        targetUserId: item.candidate_id as string,
      });
      if (!card) continue;

      visibleItems.push({
        dropItemId: item.id,
        rankOrder: item.rank_order,
        matchReasons: item.match_reasons,
        profile: card,
      });
    }

    return jsonResponse({
      ok: true,
      weekKey,
      items: visibleItems,
      emptyMessage:
        visibleItems.length === 0
          ? 'No new compatible profiles in your Weekly Drop right now. Check back on Sunday evening IST.'
          : null,
    });
  } catch (err) {
    console.error('drop-view error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to load Weekly Drop.', 500);
  }
});
