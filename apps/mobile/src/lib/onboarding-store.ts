/**
 * In-memory transient onboarding state (DOB is kept in memory only until DPDP consents are accepted).
 */
let transientDobIso: string | null = null;

export function setTransientDob(dobIso: string): void {
  transientDobIso = dobIso;
}

export function getTransientDob(): string | null {
  return transientDobIso;
}

export function clearTransientOnboarding(): void {
  transientDobIso = null;
}
