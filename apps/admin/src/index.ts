/**
 * Phase 0 Admin & Web Deletion Boundary Placeholder.
 * Full moderation console (F-23) and Google Play web-deletion portal ship in Phase 5.
 */
export interface AdminAuditAction {
  readonly actorRole: "moderator" | "admin";
  readonly action: string;
  readonly reasonCode: string;
}
