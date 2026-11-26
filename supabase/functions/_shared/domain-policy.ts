export interface DomainValidationResult {
  readonly ok: boolean;
  readonly normalizedEmail: string;
  readonly domain: string;
  readonly reason: 'ok' | 'invalid_email' | 'disposable_domain' | 'domain_not_allowed';
}

const BASIC_EMAIL_RE = /^[^\s@]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/;

export function normalizeCollegeEmail(rawEmail: string): {
  valid: boolean;
  normalizedEmail: string;
  domain: string;
} {
  const normalized = rawEmail.trim().toLowerCase();
  const match = BASIC_EMAIL_RE.exec(normalized);
  if (!match || !match[1]) {
    return { valid: false, normalizedEmail: '', domain: '' };
  }
  const [localPart] = normalized.split('@');
  if (!localPart || localPart.length > 64 || normalized.length > 254) {
    return { valid: false, normalizedEmail: '', domain: '' };
  }
  return { valid: true, normalizedEmail: normalized, domain: match[1] };
}

/**
 * Validates that an email is syntactically valid, not disposable, and matches
 * an exact allowed domain for the active college (rejects lookalike subdomains).
 */
export function validateCollegeEmailDomain(
  rawEmail: string,
  allowedDomains: readonly string[],
  disposableDomains: ReadonlySet<string>
): DomainValidationResult {
  const { valid, normalizedEmail, domain } = normalizeCollegeEmail(rawEmail);
  if (!valid) {
    return { ok: false, normalizedEmail: '', domain: '', reason: 'invalid_email' };
  }

  if (disposableDomains.has(domain)) {
    return { ok: false, normalizedEmail, domain, reason: 'disposable_domain' };
  }

  const normalizedAllowed = new Set(allowedDomains.map((d) => d.trim().toLowerCase()));
  if (!normalizedAllowed.has(domain)) {
    return { ok: false, normalizedEmail, domain, reason: 'domain_not_allowed' };
  }

  return { ok: true, normalizedEmail, domain, reason: 'ok' };
}
