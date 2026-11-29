import { z } from 'zod';
import { errorResponse, jsonResponse } from '../_shared/http.ts';
import {
  createServiceClients,
  getServerConfig,
  handlePreflight,
  normalizeSignedStorageUrl,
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

    const [{ data: viewerAccount }, { data: targetAccount }, { data: profile }] = await Promise.all([
      admin.from('accounts').select('college_id, is_verified, status').eq('id', authUser.userId).maybeSingle(),
      admin.from('accounts').select('college_id, is_verified, status').eq('id', targetId).maybeSingle(),
      admin
        .from('profiles')
        .select(
          'user_id, college_id, display_name, graduation_year, branch, intents, languages, gender, pronouns, city, city_area, is_complete, is_paused'
        )
        .eq('user_id', targetId)
        .maybeSingle(),
    ]);

    if (!profile || !targetAccount) {
      return errorResponse('PROFILE_NOT_FOUND', 'Profile not found.', 404);
    }

    if (!isSelf) {
      const allowed =
        viewerAccount?.is_verified === true &&
        viewerAccount?.status === 'verified' &&
        targetAccount.is_verified === true &&
        targetAccount.status === 'verified' &&
        profile.is_complete === true &&
        profile.is_paused === false;

      if (!allowed) {
        return errorResponse('PROFILE_NOT_FOUND', 'Profile not found.', 404);
      }
    }

    const [{ data: college }, { data: photos }, { data: interests }, { data: prompts }] =
      await Promise.all([
        admin
          .from('colleges')
          .select('id, display_name, city')
          .eq('id', profile.college_id)
          .maybeSingle(),
        admin
          .from('profile_photos')
          .select('id, position, storage_path, moderation_status')
          .eq('user_id', targetId)
          .order('position'),
        admin
          .from('profile_interests')
          .select('interest_id, interests(id, label, category)')
          .eq('user_id', targetId),
        admin
          .from('profile_prompts')
          .select('position, prompt_id, answer, prompts(id, question)')
          .eq('user_id', targetId)
          .order('position'),
      ]);

    const visiblePhotos = (photos ?? []).filter(
      (p) => isSelf || p.moderation_status === 'approved'
    );

    const signedPhotos = await Promise.all(
      visiblePhotos.map(async (photo) => {
        const { data: signed } = await admin.storage
          .from('profile-photos')
          .createSignedUrl(photo.storage_path as string, 120);
        return {
          id: photo.id,
          position: photo.position,
          signedUrl: signed?.signedUrl
            ? normalizeSignedStorageUrl(signed.signedUrl, req, cfg.isLocalDev)
            : null,
        };
      })
    );

    const isSameUniversity = viewerAccount?.college_id === profile.college_id;

    return jsonResponse({
      ok: true,
      profile: {
        userId: profile.user_id,
        displayName: profile.display_name,
        graduationYear: profile.graduation_year,
        branch: profile.branch,
        intents: profile.intents,
        languages: profile.languages,
        gender: profile.gender,
        pronouns: profile.pronouns,
        city: profile.city,
        cityArea: profile.city_area,
        isComplete: profile.is_complete,
        verifiedUniversity: {
          id: college?.id ?? profile.college_id,
          name: college?.display_name ?? 'Verified University',
          city: college?.city ?? profile.city,
          isVerified: targetAccount.is_verified,
          proximityLabel: isSameUniversity ? 'Same university' : `${college?.display_name ?? 'Partner university'} · ${profile.city}`,
        },
        photos: signedPhotos,
        interests: (interests ?? []).map((row: Record<string, unknown>) => row.interests),
        prompts: (prompts ?? []).map((row: Record<string, unknown>) => ({
          position: row.position,
          promptId: row.prompt_id,
          answer: row.answer,
          question: (row.prompts as { question?: string } | null)?.question ?? '',
        })),
      },
    });
  } catch (err) {
    console.error('profile-view error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to load profile.', 500);
  }
});
