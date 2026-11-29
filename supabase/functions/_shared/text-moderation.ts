const URL_OR_LINK_RE = /(https?:\/\/|www\.|[a-z0-9-]+\.(com|in|org|net|io|me|ly|co)\b)/i;
const MONEY_SCAM_RE =
  /\b(upi|paytm|gpay|phonepe|send money|cashapp|crypto|bitcoin|usdt|loan|investment|otp|verify link)\b/i;
const ABUSIVE_RE = /\b(kill yourself|kys|rape|blackmail|nude leak|extort)\b/i;
const SEVERE_SAFETY_RE =
  /\b(kill you|murder|bomb threat|stalking you|revenge porn|nude leak|sextort|extort|underage|i am (1[0-7]|[0-9])\b|1[0-7]\s*yo|minor|csam)\b/i;

export function moderateShortUserText(text: string | null | undefined): {
  ok: boolean;
  reasonCode: string;
  message: string;
} {
  if (!text) return { ok: true, reasonCode: 'OK', message: 'OK' };
  const trimmed = text.trim();
  if (trimmed.length === 0) return { ok: true, reasonCode: 'OK', message: 'OK' };
  if (trimmed.length > 300) {
    return {
      ok: false,
      reasonCode: 'COMMENT_TOO_LONG',
      message: 'Comment must be 300 characters or fewer.',
    };
  }
  if (URL_OR_LINK_RE.test(trimmed)) {
    return {
      ok: false,
      reasonCode: 'LINKS_NOT_ALLOWED',
      message: 'Links are not permitted in intro comments.',
    };
  }
  if (MONEY_SCAM_RE.test(trimmed) || ABUSIVE_RE.test(trimmed)) {
    return {
      ok: false,
      reasonCode: 'COMMENT_MODERATION_REJECTED',
      message: 'Your comment violates Uni-Meet safety guidelines.',
    };
  }
  return { ok: true, reasonCode: 'OK', message: 'OK' };
}

export function moderateChatMessage(text: string | null | undefined): {
  ok: boolean;
  reasonCode: string;
  message: string;
  severeSafetyFlag: boolean;
} {
  const trimmed = text?.trim() ?? '';
  if (trimmed.length === 0) {
    return {
      ok: false,
      reasonCode: 'EMPTY_MESSAGE',
      message: 'Message cannot be empty.',
      severeSafetyFlag: false,
    };
  }
  if (trimmed.length > 2000) {
    return {
      ok: false,
      reasonCode: 'MESSAGE_TOO_LONG',
      message: 'Message must be 2000 characters or fewer.',
      severeSafetyFlag: false,
    };
  }
  if (SEVERE_SAFETY_RE.test(trimmed) || ABUSIVE_RE.test(trimmed)) {
    return {
      ok: false,
      reasonCode: 'SAFETY_POLICY_VIOLATION',
      message: 'Message blocked due to safety policy.',
      severeSafetyFlag: true,
    };
  }
  if (URL_OR_LINK_RE.test(trimmed)) {
    return {
      ok: false,
      reasonCode: 'LINKS_NOT_ALLOWED',
      message: 'External links are blocked in Uni-Meet chat for anti-phishing safety.',
      severeSafetyFlag: false,
    };
  }
  if (MONEY_SCAM_RE.test(trimmed)) {
    return {
      ok: false,
      reasonCode: 'SCAM_PATTERN_REJECTED',
      message: 'Requests for money, OTPs, or payment apps are not permitted.',
      severeSafetyFlag: true,
    };
  }
  return {
    ok: true,
    reasonCode: 'OK',
    message: 'OK',
    severeSafetyFlag: false,
  };
}
