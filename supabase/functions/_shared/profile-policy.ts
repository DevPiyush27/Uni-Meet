export const ALLOWED_INTENTS = [
  'relationship',
  'dating',
  'friends_first',
  'study_buddy',
] as const;

export const ALLOWED_GENDERS = [
  'man',
  'woman',
  'non_binary',
  'prefer_not_to_say',
] as const;

export const ALLOWED_SHOW_ME = ['men', 'women', 'everyone'] as const;
export const ALLOWED_UNIVERSITY_SCOPE = ['all_universities', 'my_university_only'] as const;
export const ALLOWED_CITY_SCOPE = ['same_city', 'all_cities'] as const;

const COORD_LOOKALIKE_RE = /-?\d{1,3}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}/;

export function containsExactGpsCoordinates(text: string): boolean {
  return COORD_LOOKALIKE_RE.test(text);
}

export function validateProfileRules(input: {
  interestIds: readonly string[];
  promptAnswers: readonly { promptId: string; position: number; answer: string }[];
  city: string;
  cityArea?: string | null;
  approvedPhotoCount: number;
  hasApprovedPrimaryPhotoWithOneFace: boolean;
}): { ok: boolean; reasonCode: string; message: string; isComplete: boolean } {
  if (containsExactGpsCoordinates(input.city) || (input.cityArea && containsExactGpsCoordinates(input.cityArea))) {
    return {
      ok: false,
      reasonCode: 'EXACT_LOCATION_FORBIDDEN',
      message: 'Exact GPS coordinates are not allowed. Use city and neighborhood name only.',
      isComplete: false,
    };
  }

  const uniqueInterests = new Set(input.interestIds);
  if (uniqueInterests.size !== input.interestIds.length || uniqueInterests.size < 5 || uniqueInterests.size > 8) {
    return {
      ok: false,
      reasonCode: 'INVALID_INTEREST_COUNT',
      message: 'Please select between 5 and 8 distinct interests.',
      isComplete: false,
    };
  }

  const uniquePrompts = new Set(input.promptAnswers.map((p) => p.promptId));
  const uniquePositions = new Set(input.promptAnswers.map((p) => p.position));
  if (
    input.promptAnswers.length !== 3 ||
    uniquePrompts.size !== 3 ||
    uniquePositions.size !== 3 ||
    ![1, 2, 3].every((pos) => uniquePositions.has(pos))
  ) {
    return {
      ok: false,
      reasonCode: 'INVALID_PROMPTS',
      message: 'Please answer 3 distinct profile prompts.',
      isComplete: false,
    };
  }

  const isComplete = input.approvedPhotoCount >= 3 && input.hasApprovedPrimaryPhotoWithOneFace;
  return { ok: true, reasonCode: 'OK', message: 'Profile saved', isComplete };
}
