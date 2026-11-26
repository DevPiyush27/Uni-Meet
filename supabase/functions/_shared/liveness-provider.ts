import type { LivenessRawResult } from './liveness-policy.ts';

export type LivenessProviderName = 'aws_rekognition' | 'india_kyc_stub' | 'dev_deterministic';

export interface LivenessSessionRequest {
  readonly userId: string;
}

export interface LivenessSessionCreated {
  readonly provider: LivenessProviderName;
  readonly sessionRef: string;
  readonly clientConfig: Record<string, unknown>;
}

export interface LivenessEvaluateInput {
  readonly userId: string;
  readonly sessionRef: string;
  /**
   * Used ONLY in local dev / automated test mode (`dev_deterministic`) to exercise
   * pass / borderline / fail / underage paths without calling paid cloud APIs.
   */
  readonly devOutcomeHint?: 'pass' | 'borderline' | 'fail' | 'underage';
}

export interface LivenessProviderAdapter {
  readonly name: LivenessProviderName;
  createSession(input: LivenessSessionRequest): Promise<LivenessSessionCreated>;
  evaluateSession(input: LivenessEvaluateInput): Promise<LivenessRawResult>;
}

const DEV_OUTCOMES: Record<NonNullable<LivenessEvaluateInput['devOutcomeHint']>, LivenessRawResult> = {
  pass: { livenessScore: 94.5, faceMatchScore: null, estimatedAgeMin: 20, estimatedAgeMax: 24 },
  borderline: {
    livenessScore: 72.0,
    faceMatchScore: null,
    estimatedAgeMin: 18,
    estimatedAgeMax: 21,
  },
  fail: { livenessScore: 38.0, faceMatchScore: null, estimatedAgeMin: 20, estimatedAgeMax: 25 },
  underage: { livenessScore: 93.0, faceMatchScore: null, estimatedAgeMin: 14, estimatedAgeMax: 17 },
};

export function createLivenessProvider(
  configuredProvider: string | undefined,
  isLocalDev: boolean
): LivenessProviderAdapter {
  if (!configuredProvider || configuredProvider === 'dev_deterministic') {
    if (!isLocalDev) {
      throw new Error('dev_deterministic liveness provider is forbidden outside local dev.');
    }
    return {
      name: 'dev_deterministic',
      async createSession({ userId }) {
        return {
          provider: 'dev_deterministic',
          sessionRef: `dev-sess-${userId.slice(0, 8)}-${crypto.randomUUID()}`,
          clientConfig: {
            mode: 'dev_deterministic',
            privacyNotice: 'Ephemeral check only; zero images or templates stored.',
          },
        };
      },
      async evaluateSession({ devOutcomeHint = 'pass' }) {
        return DEV_OUTCOMES[devOutcomeHint];
      },
    };
  }

  if (configuredProvider === 'aws_rekognition') {
    throw new Error(
      'aws_rekognition adapter requires AWS_REGION + IAM credentials and Mumbai/DPDP VERIFY-LEGAL check before enabling in staging/prod.'
    );
  }

  if (configuredProvider === 'india_kyc_stub') {
    throw new Error(
      'india_kyc_stub adapter requires vendor DPA (zero retention / zero training) and API secrets before enabling in staging/prod.'
    );
  }

  throw new Error(`Unsupported liveness provider: ${configuredProvider}`);
}
