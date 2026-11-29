import { callEdgeFunction, getAccessTokenOrThrow } from '@/lib/edge-client';
import { getSupabaseClient } from '@/lib/supabase';

export interface CuratedInterest {
  readonly id: string;
  readonly label: string;
  readonly category: string;
}

export interface CuratedPrompt {
  readonly id: string;
  readonly question: string;
}

export interface CuratedLanguage {
  readonly code: string;
  readonly label: string;
}

export interface ProfileCatalog {
  readonly interests: CuratedInterest[];
  readonly prompts: CuratedPrompt[];
  readonly languages: CuratedLanguage[];
}

export interface UploadedPhotoInfo {
  readonly id: string;
  readonly position: number;
  readonly mimeType: string;
  readonly byteSize: number;
  readonly exifStripped: boolean;
  readonly faceCount: number;
}

export interface ProfileViewData {
  readonly userId: string;
  readonly displayName: string;
  readonly graduationYear: number;
  readonly branch: string | null;
  readonly intents: string[];
  readonly languages: string[];
  readonly gender: string | null;
  readonly pronouns: string | null;
  readonly city: string;
  readonly cityArea: string | null;
  readonly isComplete: boolean;
  readonly verifiedUniversity: {
    readonly id: string;
    readonly name: string;
    readonly city: string;
    readonly isVerified: boolean;
    readonly proximityLabel: string;
  };
  readonly photos: {
    readonly id: string;
    readonly position: number;
    readonly signedUrl: string | null;
  }[];
  readonly interests: CuratedInterest[];
  readonly prompts: {
    readonly position: number;
    readonly promptId: string;
    readonly answer: string;
    readonly question: string;
  }[];
}

export async function fetchProfileCatalog(): Promise<ProfileCatalog> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase client is not configured.');

  const [interestsRes, promptsRes, languagesRes] = await Promise.all([
    client.from('interests').select('id, label, category').eq('is_active', true).order('sort_order'),
    client.from('prompts').select('id, question').eq('is_active', true).order('sort_order'),
    client.from('languages').select('code, label').eq('is_active', true).order('sort_order'),
  ]);

  if (interestsRes.error) throw new Error(interestsRes.error.message);
  if (promptsRes.error) throw new Error(promptsRes.error.message);
  if (languagesRes.error) throw new Error(languagesRes.error.message);

  return {
    interests: (interestsRes.data ?? []) as CuratedInterest[],
    prompts: (promptsRes.data ?? []) as CuratedPrompt[],
    languages: (languagesRes.data ?? []) as CuratedLanguage[],
  };
}

export async function uploadProfilePhoto(position: number, imageBase64: string) {
  const token = await getAccessTokenOrThrow();
  return callEdgeFunction<{
    ok: true;
    photo: UploadedPhotoInfo;
    badgeRevoked: boolean;
  }>('profile-photo-upload', { position, imageBase64 }, token);
}

export async function upsertProfile(payload: {
  displayName: string;
  graduationYear: number;
  branch: string | null;
  intents: ('relationship' | 'dating' | 'friends_first' | 'study_buddy')[];
  languages: string[];
  gender: 'man' | 'woman' | 'non_binary' | 'prefer_not_to_say' | null;
  showMe: 'men' | 'women' | 'everyone' | null;
  pronouns: string | null;
  city: string;
  cityArea: string | null;
  universityScope: 'all_universities' | 'my_university_only';
  cityScope: 'same_city' | 'all_cities';
  interestIds: string[];
  promptAnswers: { promptId: string; position: number; answer: string }[];
}) {
  const token = await getAccessTokenOrThrow();
  return callEdgeFunction<{ ok: true; isComplete: boolean; approvedPhotoCount: number }>(
    'profile-upsert',
    payload,
    token
  );
}

export async function fetchProfileView(targetUserId?: string) {
  const token = await getAccessTokenOrThrow();
  return callEdgeFunction<{ ok: true; profile: ProfileViewData }>(
    'profile-view',
    targetUserId ? { targetUserId } : {},
    token
  );
}
