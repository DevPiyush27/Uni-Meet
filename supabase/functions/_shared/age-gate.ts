export interface AgeEvaluation {
  readonly validDate: boolean;
  readonly ageYears: number;
  readonly is18Plus: boolean;
  readonly isoDob: string;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Evaluates whether a YYYY-MM-DD date of birth is at least 18 years old on `referenceDate`.
 * Rejects impossible calendar dates (e.g. Feb 30) and future dates.
 */
export function evaluateMinimumAge(
  dobIso: string,
  minimumAge = 18,
  referenceDate: Date = new Date()
): AgeEvaluation {
  const match = ISO_DATE_RE.exec(dobIso.trim());
  if (!match) {
    return { validDate: false, ageYears: 0, is18Plus: false, isoDob: '' };
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return { validDate: false, ageYears: 0, is18Plus: false, isoDob: '' };
  }

  const refYear = referenceDate.getUTCFullYear();
  const refMonth = referenceDate.getUTCMonth() + 1;
  const refDay = referenceDate.getUTCDate();

  if (year < 1900 || parsed.getTime() > Date.UTC(refYear, refMonth - 1, refDay)) {
    return { validDate: false, ageYears: 0, is18Plus: false, isoDob: '' };
  }

  let age = refYear - year;
  if (refMonth < month || (refMonth === month && refDay < day)) {
    age -= 1;
  }

  return {
    validDate: true,
    ageYears: age,
    is18Plus: age >= minimumAge,
    isoDob: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
  };
}
