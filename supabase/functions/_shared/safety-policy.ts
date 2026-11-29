export const REPORT_CATEGORIES = [
  'fake_profile',
  'underage',
  'harassment',
  'nudity',
  'ncii',
  'scam',
  'hate',
  'safety_threat',
  'other',
] as const;

export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

export function getReportPriority(category: ReportCategory): 1 | 2 | 3 {
  if (category === 'underage' || category === 'safety_threat' || category === 'ncii') {
    return 1;
  }
  if (
    category === 'harassment' ||
    category === 'nudity' ||
    category === 'scam' ||
    category === 'hate'
  ) {
    return 2;
  }
  return 3;
}

export interface SafetyEvaluationResult {
  readonly priority: 1 | 2 | 3;
  readonly autoEscalate: boolean;
  readonly preserveEvidence: boolean;
  readonly suspendAccount: boolean;
  readonly strikeAction: 'none' | 'warning' | 'temp_suspension' | 'permanent_ban';
  readonly reasonCode: string;
}

/**
 * Evaluates automated trust & safety containment without letting a single
 * uncorroborated grief-report ban an innocent user, while immediately containing
 * corroborated threats, NCII, underage, or server-verified abusive chat evidence.
 */
export function evaluateAutomatedSafetyOutcome(params: {
  category: ReportCategory;
  evidenceFlagged: boolean;
  distinctReportersCount: number;
  activeStrikesCount: number;
}): SafetyEvaluationResult {
  const { category, evidenceFlagged, distinctReportersCount, activeStrikesCount } = params;
  const priority = getReportPriority(category);
  const isCriticalCategory =
    category === 'underage' || category === 'safety_threat' || category === 'ncii';

  if (isCriticalCategory && (evidenceFlagged || distinctReportersCount >= 2)) {
    return {
      priority: 1,
      autoEscalate: true,
      preserveEvidence: true,
      suspendAccount: true,
      strikeAction: 'permanent_ban',
      reasonCode: `AUTO_BAN_${category.toUpperCase()}`,
    };
  }

  if (
    distinctReportersCount >= 3 ||
    (activeStrikesCount >= 1 && distinctReportersCount >= 2) ||
    (evidenceFlagged && (category === 'scam' || category === 'harassment' || category === 'hate' || category === 'nudity'))
  ) {
    return {
      priority,
      autoEscalate: true,
      preserveEvidence: priority === 1 || evidenceFlagged,
      suspendAccount: true,
      strikeAction: 'temp_suspension',
      reasonCode: `AUTO_SUSPEND_${category.toUpperCase()}`,
    };
  }

  if (distinctReportersCount === 2) {
    return {
      priority,
      autoEscalate: isCriticalCategory || priority === 2,
      preserveEvidence: isCriticalCategory,
      suspendAccount: false,
      strikeAction: 'warning',
      reasonCode: `AUTO_WARNING_${category.toUpperCase()}`,
    };
  }

  return {
    priority,
    autoEscalate: isCriticalCategory || evidenceFlagged,
    preserveEvidence: isCriticalCategory,
    suspendAccount: false,
    strikeAction: 'none',
    reasonCode: `QUEUED_${category.toUpperCase()}`,
  };
}
