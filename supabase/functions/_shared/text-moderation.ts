const URL_OR_LINK_RE = /(https?:\/\/|www\.|[a-z0-9-]+\.(com|in|org|net|io|me|ly|co)\b)/i;
const MONEY_SCAM_RE =
  /\b(upi|paytm|gpay|phonepe|send money|cashapp|crypto|bitcoin|usdt|loan|investment|otp|verify link)\b/i;
const ABUSIVE_RE = /\b(kill yourself|kys|rape|blackmail|nude leak|extort)\b/i;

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
