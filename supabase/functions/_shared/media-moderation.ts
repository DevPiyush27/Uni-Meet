export interface MediaModerationInput {
  readonly imageBytes: Uint8Array;
  readonly position: number;
  /**
   * Used ONLY in local dev/test mode (`dev_deterministic`). Ignored in staging/prod.
   */
  readonly devModerationHint?: 'approve_single_face' | 'reject_nsfw' | 'no_face' | 'multi_face';
}

export interface MediaModerationResult {
  readonly status: 'approved' | 'rejected' | 'pending_review';
  readonly faceCount: number;
  readonly reason: string;
}

export interface MediaModerationProvider {
  moderateUpload(input: MediaModerationInput): Promise<MediaModerationResult>;
}

/**
 * Evaluates moderation outcome against photo slot policy (slot #1 requires exactly 1 face).
 */
export function evaluateUploadModeration(
  position: number,
  result: MediaModerationResult
): { accepted: boolean; reasonCode: string; message: string } {
  if (result.status !== 'approved') {
    return {
      accepted: false,
      reasonCode: 'MODERATION_REJECTED',
      message: 'This photo does not meet safety guidelines.',
    };
  }

  if (position === 1 && result.faceCount !== 1) {
    return {
      accepted: false,
      reasonCode: 'PRIMARY_PHOTO_FACE_REQUIRED',
      message: 'Your first profile photo must clearly show exactly one face.',
    };
  }

  return { accepted: true, reasonCode: 'OK', message: 'Approved' };
}

export function createMediaModerationProvider(
  configuredProvider: string | undefined,
  isLocalDev: boolean
): MediaModerationProvider {
  if (!configuredProvider || configuredProvider === 'dev_deterministic') {
    if (!isLocalDev) {
      throw new Error('dev_deterministic media moderation is forbidden outside local dev.');
    }

    return {
      async moderateUpload({ devModerationHint = 'approve_single_face' }) {
        switch (devModerationHint) {
          case 'reject_nsfw':
            return { status: 'rejected', faceCount: 1, reason: 'unsafe_content' };
          case 'no_face':
            return { status: 'approved', faceCount: 0, reason: 'ok' };
          case 'multi_face':
            return { status: 'approved', faceCount: 2, reason: 'ok' };
          default:
            return { status: 'approved', faceCount: 1, reason: 'ok' };
        }
      },
    };
  }

  throw new Error(
    `Media moderation provider '${configuredProvider}' requires credentials and config before staging/prod.`
  );
}
