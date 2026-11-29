export interface CandidateMatchInput {
  readonly userId: string;
  readonly collegeId: string;
  readonly city: string;
  readonly graduationYear: number;
  readonly branch: string | null;
  readonly gender: string | null;
  readonly showMe: 'men' | 'women' | 'everyone' | null;
  readonly universityScope: 'all_universities' | 'my_university_only';
  readonly cityScope: 'same_city' | 'all_cities';
  readonly intents: readonly string[];
  readonly languages: readonly string[];
  readonly interestIds: readonly string[];
  readonly interestCategories: readonly string[];
  readonly lastActiveIso: string;
  readonly weeklyExposureCount: number;
}

export interface StealthRuleInput {
  readonly isEnabled: boolean;
  readonly hiddenUserIds: readonly string[];
  readonly hiddenCollegeIds: readonly string[];
  readonly hiddenGradYears: readonly number[];
  readonly hiddenBranches: readonly string[];
}

export const DROP_CONFIG = {
  defaultDropSize: 5,
  defaultWeeklyExposureCap: 25,
  weights: {
    interests: 0.5,
    intents: 0.2,
    languagesAndCategories: 0.1,
    activity: 0.1,
    fairness: 0.1,
  },
} as const;

export function getIstWeekKey(now: Date = new Date()): string {
  // Shift UTC -> IST (+05:30) and compute ISO-8601 week key YYYY-Www
  const istMs = now.getTime() + 5.5 * 60 * 60 * 1000;
  const d = new Date(istMs);
  const utcDay = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - utcDay);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function matchesShowMePreference(
  viewerShowMe: 'men' | 'women' | 'everyone' | null,
  candidateGender: string | null
): boolean {
  if (!viewerShowMe || viewerShowMe === 'everyone') return true;
  if (viewerShowMe === 'men') return candidateGender === 'man';
  if (viewerShowMe === 'women') return candidateGender === 'woman';
  return false;
}

export function isHiddenByStealth(
  candidate: Pick<CandidateMatchInput, 'userId' | 'collegeId' | 'graduationYear' | 'branch'>,
  rule: StealthRuleInput | null | undefined
): boolean {
  if (!rule || !rule.isEnabled) return false;
  if (rule.hiddenUserIds.includes(candidate.userId)) return true;
  if (rule.hiddenCollegeIds.includes(candidate.collegeId)) return true;
  if (rule.hiddenGradYears.includes(candidate.graduationYear)) return true;
  if (
    candidate.branch &&
    rule.hiddenBranches.some((b) => b.trim().toLowerCase() === candidate.branch!.trim().toLowerCase())
  ) {
    return true;
  }
  return false;
}

export function isCandidateEligible(params: {
  viewer: CandidateMatchInput;
  candidate: CandidateMatchInput;
  viewerStealth?: StealthRuleInput | null;
  candidateStealth?: StealthRuleInput | null;
  isBlockedBidirectional: boolean;
  alreadyShownOrMatchedOrLiked: boolean;
  weeklyExposureCap: number;
}): boolean {
  const { viewer, candidate } = params;
  if (viewer.userId === candidate.userId) return false;
  if (params.isBlockedBidirectional) return false;
  if (params.alreadyShownOrMatchedOrLiked) return false;
  if (candidate.weeklyExposureCount >= params.weeklyExposureCap) return false;

  if (isHiddenByStealth(candidate, params.viewerStealth)) return false;
  if (isHiddenByStealth(viewer, params.candidateStealth)) return false;

  // Multi-university preference respected in BOTH directions
  if (
    (viewer.universityScope === 'my_university_only' ||
      candidate.universityScope === 'my_university_only') &&
    viewer.collegeId !== candidate.collegeId
  ) {
    return false;
  }

  // City preference respected in BOTH directions
  if (
    (viewer.cityScope === 'same_city' || candidate.cityScope === 'same_city') &&
    viewer.city.trim().toLowerCase() !== candidate.city.trim().toLowerCase()
  ) {
    return false;
  }

  // Mutual Show Me preferences
  if (
    !matchesShowMePreference(viewer.showMe, candidate.gender) ||
    !matchesShowMePreference(candidate.showMe, viewer.gender)
  ) {
    return false;
  }

  // At least 1 overlapping intent
  const viewerIntents = new Set(viewer.intents);
  return candidate.intents.some((i) => viewerIntents.has(i));
}

export function scoreDropCandidate(params: {
  viewer: CandidateMatchInput;
  candidate: CandidateMatchInput;
  interestFrequencies: ReadonlyMap<string, number>;
  totalActiveUsers: number;
  weeklyExposureCap: number;
  now?: Date;
}): {
  score: number;
  sharedInterestIds: string[];
  sharedIntents: string[];
  sharedLanguages: string[];
} {
  const { viewer, candidate, interestFrequencies, totalActiveUsers, weeklyExposureCap } = params;
  const nowMs = (params.now ?? new Date()).getTime();
  const poolSize = Math.max(2, totalActiveUsers);

  // 1. Weighted interest overlap (50%) — rare shared interests carry higher IDF weight
  const idf = (interestId: string) => {
    const freq = interestFrequencies.get(interestId) ?? 1;
    return Math.log(1 + poolSize / (1 + freq));
  };
  const candidateInterests = new Set(candidate.interestIds);
  const sharedInterestIds = viewer.interestIds.filter((i) => candidateInterests.has(i));
  const viewerMaxWeight = viewer.interestIds.reduce((sum, id) => sum + idf(id), 0) || 1;
  const sharedWeight = sharedInterestIds.reduce((sum, id) => sum + idf(id), 0);
  const interestScore = Math.min(1, sharedWeight / viewerMaxWeight);

  // 2. Intent strength (20%)
  const candidateIntents = new Set(candidate.intents);
  const sharedIntents = viewer.intents.filter((i) => candidateIntents.has(i));
  const intentDenom = Math.max(1, Math.min(viewer.intents.length, candidate.intents.length));
  const intentScore = Math.min(1, sharedIntents.length / intentDenom);

  // 3. Shared languages + interest category overlap (10%)
  const candidateLangs = new Set(candidate.languages);
  const sharedLanguages = viewer.languages.filter((l) => candidateLangs.has(l));
  const langScore = Math.min(1, sharedLanguages.length / Math.max(1, viewer.languages.length));

  const candidateCats = new Set(candidate.interestCategories);
  const viewerCats = Array.from(new Set(viewer.interestCategories));
  const sharedCatCount = viewerCats.filter((c) => candidateCats.has(c)).length;
  const catScore = viewerCats.length > 0 ? Math.min(1, sharedCatCount / viewerCats.length) : 0;
  const langAndCatScore = 0.5 * langScore + 0.5 * catScore;

  // 4. Recent activity (10%)
  const ageDays = Math.max(0, (nowMs - Date.parse(candidate.lastActiveIso)) / 86400000);
  const activityScore = ageDays <= 7 ? 1 : ageDays <= 30 ? 0.5 : 0.1;

  // 5. Fairness boost for under-exposed profiles (10%)
  const cap = Math.max(1, weeklyExposureCap);
  const fairnessScore = Math.max(0, 1 - candidate.weeklyExposureCount / cap);

  const w = DROP_CONFIG.weights;
  const score =
    w.interests * interestScore +
    w.intents * intentScore +
    w.languagesAndCategories * langAndCatScore +
    w.activity * activityScore +
    w.fairness * fairnessScore;

  return {
    score: Number(score.toFixed(6)),
    sharedInterestIds,
    sharedIntents,
    sharedLanguages,
  };
}
