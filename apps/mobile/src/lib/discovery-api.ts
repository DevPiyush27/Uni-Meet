import { callEdgeFunction, getAccessTokenOrThrow } from './edge-client';
import type { ProfileViewData } from './profile-api';

export interface DropMatchReasons {
  sharedInterestCount?: number;
  sharedIntents?: string[];
  sharedLanguages?: string[];
  universityScopeMatched?: boolean;
}

export interface DropItemCard {
  dropItemId: string;
  rankOrder: number;
  matchReasons: DropMatchReasons;
  profile: ProfileViewData;
}

export interface DropViewResponse {
  ok: true;
  weekKey: string;
  items: DropItemCard[];
  emptyMessage: string | null;
}

export interface DropGenerateResponse {
  ok: true;
  weekKey: string;
  usersProcessed: number;
  itemsGenerated: number;
}

export interface LikeActionResponse {
  ok: true;
  status: 'active' | 'matched' | 'passed' | 'withdrawn';
  isMatch?: boolean;
  matchId?: string;
}

export interface CrushCandidate {
  userId: string;
  displayName: string;
  graduationYear: number;
  universityName: string;
  city: string;
}

export interface MyCrushItem {
  id: string;
  recipientId: string;
  displayName: string;
  universityName: string;
  status: 'active' | 'matched';
  weekKey: string;
}

export interface CrushListResponse {
  ok: true;
  weekKey: string;
  weeklyUsed: number;
  weeklyLimit: number;
  crushes: MyCrushItem[];
}

export interface CrushAddResponse {
  ok: true;
  status: 'recorded' | 'matched';
  isMatch: boolean;
  matchId?: string;
}

export interface MatchCard {
  matchId: string;
  origin: 'like' | 'secret_crush';
  createdAt: string;
  profile: ProfileViewData;
}

export interface MatchListResponse {
  ok: true;
  matches: MatchCard[];
}

export function createIdempotencyKey(prefix: string): string {
  const randomUuid =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}-${randomUuid}`.slice(0, 128);
}

export async function generateWeeklyDrop(weekKey?: string): Promise<DropGenerateResponse> {
  const accessToken = await getAccessTokenOrThrow();
  return callEdgeFunction<DropGenerateResponse>(
    'drop-generate',
    weekKey ? { weekKey } : {},
    accessToken
  );
}

export async function fetchWeeklyDrop(weekKey?: string): Promise<DropViewResponse> {
  const accessToken = await getAccessTokenOrThrow();
  return callEdgeFunction<DropViewResponse>(
    'drop-view',
    weekKey ? { weekKey } : {},
    accessToken
  );
}

export async function sendLike(params: {
  recipientId: string;
  targetType: 'photo' | 'prompt';
  targetPhotoId?: string;
  targetPromptId?: string;
  comment?: string;
  idempotencyKey?: string;
}): Promise<LikeActionResponse> {
  const accessToken = await getAccessTokenOrThrow();
  const trimmedComment = params.comment?.trim() ?? '';
  return callEdgeFunction<LikeActionResponse>(
    'like-send',
    {
      action: 'like',
      recipientId: params.recipientId,
      targetType: params.targetType,
      targetPhotoId: params.targetPhotoId,
      targetPromptId: params.targetPromptId,
      comment: trimmedComment.length > 0 ? trimmedComment : null,
      idempotencyKey: params.idempotencyKey ?? createIdempotencyKey('like'),
    },
    accessToken
  );
}

export async function passDropCandidate(recipientId: string): Promise<LikeActionResponse> {
  const accessToken = await getAccessTokenOrThrow();
  return callEdgeFunction<LikeActionResponse>(
    'like-send',
    { action: 'pass', recipientId },
    accessToken
  );
}

export async function withdrawLike(recipientId: string): Promise<LikeActionResponse> {
  const accessToken = await getAccessTokenOrThrow();
  return callEdgeFunction<LikeActionResponse>(
    'like-send',
    { action: 'withdraw', recipientId },
    accessToken
  );
}

export async function fetchMyCrushes(): Promise<CrushListResponse> {
  const accessToken = await getAccessTokenOrThrow();
  return callEdgeFunction<CrushListResponse>('crush-submit', { action: 'list_mine' }, accessToken);
}

export async function searchCrushCandidates(query?: string): Promise<CrushCandidate[]> {
  const accessToken = await getAccessTokenOrThrow();
  const res = await callEdgeFunction<{ ok: true; candidates: CrushCandidate[] }>(
    'crush-submit',
    { action: 'search_candidates', query: query ?? '' },
    accessToken
  );
  return res.candidates;
}

export async function addSecretCrush(
  recipientId: string,
  idempotencyKey?: string
): Promise<CrushAddResponse> {
  const accessToken = await getAccessTokenOrThrow();
  return callEdgeFunction<CrushAddResponse>(
    'crush-submit',
    {
      action: 'add',
      recipientId,
      idempotencyKey: idempotencyKey ?? createIdempotencyKey('crush'),
    },
    accessToken
  );
}

export async function withdrawSecretCrush(recipientId: string): Promise<{ ok: true; status: 'withdrawn' }> {
  const accessToken = await getAccessTokenOrThrow();
  return callEdgeFunction<{ ok: true; status: 'withdrawn' }>(
    'crush-submit',
    { action: 'withdraw', recipientId },
    accessToken
  );
}

export async function fetchMatches(): Promise<MatchListResponse> {
  const accessToken = await getAccessTokenOrThrow();
  return callEdgeFunction<MatchListResponse>('match-list', { action: 'list' }, accessToken);
}

export async function unmatchUser(matchId: string): Promise<{ ok: true; status: 'unmatched' }> {
  const accessToken = await getAccessTokenOrThrow();
  return callEdgeFunction<{ ok: true; status: 'unmatched' }>(
    'match-list',
    { action: 'unmatch', matchId },
    accessToken
  );
}
