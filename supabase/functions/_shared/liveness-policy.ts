export type LivenessDecisionStatus =
  | 'passed'
  | 'borderline_review'
  | 'failed'
  | 'underage_suspected';

export interface LivenessRawResult {
  readonly livenessScore: number;
  readonly faceMatchScore: number | null;
  readonly estimatedAgeMin: number;
  readonly estimatedAgeMax: number;
}

export interface LivenessEvaluation {
  readonly status: LivenessDecisionStatus;
  readonly accountStatus: 'verified' | 'manual_review_liveness' | 'pending_selfie' | 'suspended';
  readonly isVerified: boolean;
  readonly shouldTriggerUnderageReview: boolean;
}

export const LIVENESS_THRESHOLDS = {
  maxAttemptsPer24Hours: 3,
  passLivenessMin: 85,
  borderlineLivenessMin: 60,
  passMatchMin: 85,
  borderlineMatchMin: 70,
  hardUnderageMaxCeiling: 17,
  hardUnderageMinFloor: 15,
} as const;

/**
 * Evaluates liveness, optional face match, and age sanity check.
 * Borderline scores never auto-accept; any underage signal suspends the account immediately.
 */
export function evaluateLivenessDecision(input: LivenessRawResult): LivenessEvaluation {
  if (
    input.estimatedAgeMax <= LIVENESS_THRESHOLDS.hardUnderageMaxCeiling ||
    input.estimatedAgeMin <= LIVENESS_THRESHOLDS.hardUnderageMinFloor
  ) {
    return {
      status: 'underage_suspected',
      accountStatus: 'suspended',
      isVerified: false,
      shouldTriggerUnderageReview: true,
    };
  }

  if (
    input.livenessScore < LIVENESS_THRESHOLDS.borderlineLivenessMin ||
    (input.faceMatchScore !== null &&
      input.faceMatchScore < LIVENESS_THRESHOLDS.borderlineMatchMin)
  ) {
    return {
      status: 'failed',
      accountStatus: 'pending_selfie',
      isVerified: false,
      shouldTriggerUnderageReview: false,
    };
  }

  const livenessPass = input.livenessScore >= LIVENESS_THRESHOLDS.passLivenessMin;
  const matchPass =
    input.faceMatchScore === null || input.faceMatchScore >= LIVENESS_THRESHOLDS.passMatchMin;
  const agePass = input.estimatedAgeMin >= 18;

  if (livenessPass && matchPass && agePass) {
    return {
      status: 'passed',
      accountStatus: 'verified',
      isVerified: true,
      shouldTriggerUnderageReview: false,
    };
  }

  return {
    status: 'borderline_review',
    accountStatus: 'manual_review_liveness',
    isVerified: false,
    shouldTriggerUnderageReview: false,
  };
}
