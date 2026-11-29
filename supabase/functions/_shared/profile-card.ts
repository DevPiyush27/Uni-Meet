import type { SupabaseClient } from '@supabase/supabase-js';
import { normalizeSignedStorageUrl } from './server.ts';

export async function buildHydratedProfileCard(params: {
  admin: SupabaseClient;
  req: Request;
  isLocalDev: boolean;
  viewerCollegeId: string;
  targetUserId: string;
  includeUnapprovedPhotos?: boolean;
}) {
  const { admin, req, isLocalDev, viewerCollegeId, targetUserId, includeUnapprovedPhotos } = params;

  const [{ data: profile }, { data: targetAccount }] = await Promise.all([
    admin
      .from('profiles')
      .select(
        'user_id, college_id, display_name, graduation_year, branch, intents, languages, gender, pronouns, city, city_area, is_complete, is_paused'
      )
      .eq('user_id', targetUserId)
      .maybeSingle(),
    admin.from('accounts').select('is_verified').eq('id', targetUserId).maybeSingle(),
  ]);

  if (!profile || !targetAccount) return null;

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
        .eq('user_id', targetUserId)
        .order('position'),
      admin
        .from('profile_interests')
        .select('interest_id, interests(id, label, category)')
        .eq('user_id', targetUserId),
      admin
        .from('profile_prompts')
        .select('position, prompt_id, answer, prompts(id, question)')
        .eq('user_id', targetUserId)
        .order('position'),
    ]);

  const visiblePhotos = (photos ?? []).filter(
    (p) => includeUnapprovedPhotos || p.moderation_status === 'approved'
  );

  const signedPhotos = await Promise.all(
    visiblePhotos.map(async (photo) => {
      const { data: signed } = await admin.storage
        .from('profile-photos')
        .createSignedUrl(photo.storage_path as string, 120);
      return {
        id: photo.id as string,
        position: photo.position as number,
        signedUrl: signed?.signedUrl
          ? normalizeSignedStorageUrl(signed.signedUrl, req, isLocalDev)
          : null,
      };
    })
  );

  const isSameUniversity = viewerCollegeId === profile.college_id;

  return {
    userId: profile.user_id as string,
    displayName: profile.display_name as string,
    graduationYear: profile.graduation_year as number,
    branch: (profile.branch as string | null) ?? null,
    intents: profile.intents as string[],
    languages: profile.languages as string[],
    gender: (profile.gender as string | null) ?? null,
    pronouns: (profile.pronouns as string | null) ?? null,
    city: profile.city as string,
    cityArea: (profile.city_area as string | null) ?? null,
    isComplete: profile.is_complete as boolean,
    verifiedUniversity: {
      id: (college?.id as string | undefined) ?? (profile.college_id as string),
      name: (college?.display_name as string | undefined) ?? 'Verified University',
      city: (college?.city as string | undefined) ?? (profile.city as string),
      isVerified: Boolean(targetAccount.is_verified),
      proximityLabel: isSameUniversity
        ? 'Same university'
        : `${(college?.display_name as string | undefined) ?? 'Partner university'} · ${profile.city}`,
    },
    photos: signedPhotos,
    interests: (interests ?? []).map((row: Record<string, unknown>) => row.interests),
    prompts: (prompts ?? []).map((row: Record<string, unknown>) => ({
      position: row.position as number,
      promptId: row.prompt_id as string,
      answer: row.answer as string,
      question: (row.prompts as { question?: string } | null)?.question ?? '',
    })),
  };
}
