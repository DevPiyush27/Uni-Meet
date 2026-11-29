import { z } from 'zod';
import { errorResponse, jsonResponse } from '../_shared/http.ts';
import { dispatchUserNotification } from '../_shared/notifications.ts';
import {
  evaluateAutomatedSafetyOutcome,
  REPORT_CATEGORIES,
} from '../_shared/safety-policy.ts';
import {
  createServiceClients,
  enforceRateLimitBucket,
  getServerConfig,
  handlePreflight,
  requireAuthenticatedUser,
} from '../_shared/server.ts';
import { moderateChatMessage, moderateShortUserText } from '../_shared/text-moderation.ts';

const ReportSchema = z.object({
  reportedUserId: z.string().uuid(),
  contextType: z.enum(['drop', 'profile', 'match', 'chat']),
  matchId: z.string().uuid().optional(),
  messageId: z.string().uuid().optional(),
  category: z.enum(REPORT_CATEGORIES),
  details: z.string().max(1000).nullable().optional(),
  alsoBlock: z.boolean().optional(),
  idempotencyKey: z.string().min(8).max(128),
});

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  try {
    const cfg = getServerConfig();
    const { admin } = createServiceClients(cfg);
    const authUser = await requireAuthenticatedUser(req, admin);
    if (authUser instanceof Response) return authUser;

    const rate = await enforceRateLimitBucket(
      admin,
      `safety_report:user:${authUser.userId}`,
      10,
      3600,
      1800
    );
    if (!rate.allowed) {
      return errorResponse('RATE_LIMITED', 'Too many reports submitted. Please wait.', 429, {
        retryAfterSeconds: rate.retryAfterSeconds,
      });
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = ReportSchema.safeParse(rawBody);
    if (!parsed.success) {
      return errorResponse('INVALID_INPUT', 'Invalid safety report payload.', 400);
    }

    if (parsed.data.reportedUserId === authUser.userId) {
      return errorResponse('INVALID_TARGET', 'Cannot report your own account.', 400);
    }

    // Idempotent replay
    const { data: existingIdemp } = await admin
      .from('reports')
      .select('id, priority, status, auto_escalated')
      .eq('reporter_id', authUser.userId)
      .eq('idempotency_key', parsed.data.idempotencyKey)
      .maybeSingle();

    if (existingIdemp) {
      return jsonResponse({
        ok: true,
        reportId: existingIdemp.id,
        priority: existingIdemp.priority,
        status: existingIdemp.status,
        autoEscalated: existingIdemp.auto_escalated,
        blocked: parsed.data.alsoBlock !== false,
      });
    }

    const { data: targetAccount } = await admin
      .from('accounts')
      .select('id, status')
      .eq('id', parsed.data.reportedUserId)
      .maybeSingle();

    if (!targetAccount) {
      // Anti-enumeration identical success shape if account does not exist
      return jsonResponse({
        ok: true,
        reportId: crypto.randomUUID(),
        priority: 3,
        status: 'open',
        autoEscalated: false,
        blocked: parsed.data.alsoBlock !== false,
      });
    }

    const shouldBlock = parsed.data.alsoBlock !== false;
    if (shouldBlock) {
      await admin.from('blocks').upsert(
        {
          blocker_id: authUser.userId,
          blocked_id: parsed.data.reportedUserId,
          reason: `report:${parsed.data.category}`,
        },
        { onConflict: 'blocker_id,blocked_id' }
      );

      const low =
        authUser.userId < parsed.data.reportedUserId ? authUser.userId : parsed.data.reportedUserId;
      const high =
        authUser.userId < parsed.data.reportedUserId ? parsed.data.reportedUserId : authUser.userId;

      await admin
        .from('matches')
        .update({
          status: 'unmatched',
          unmatched_by: authUser.userId,
          unmatched_at: new Date().toISOString(),
        })
        .eq('user_low', low)
        .eq('user_high', high)
        .eq('status', 'active');
    }

    // Verify server-side evidence flags (never blindly trust client accusations for instant bans)
    let evidenceFlagged = false;
    let verifiedMessageId: string | null = null;
    if (parsed.data.messageId) {
      const { data: msg } = await admin
        .from('messages')
        .select('id, body, sender_id, recipient_id')
        .eq('id', parsed.data.messageId)
        .eq('sender_id', parsed.data.reportedUserId)
        .eq('recipient_id', authUser.userId)
        .maybeSingle();

      if (msg) {
        verifiedMessageId = msg.id as string;
        const msgCheck = moderateChatMessage(msg.body as string);
        if (!msgCheck.ok && msgCheck.severeSafetyFlag) {
          evidenceFlagged = true;
        }
      }
    }

    if (!evidenceFlagged && parsed.data.contextType === 'drop') {
      const { data: receivedLike } = await admin
        .from('likes')
        .select('comment')
        .eq('sender_id', parsed.data.reportedUserId)
        .eq('recipient_id', authUser.userId)
        .maybeSingle();

      if (receivedLike?.comment) {
        const likeCheck = moderateShortUserText(receivedLike.comment as string);
        if (!likeCheck.ok) {
          evidenceFlagged = true;
        }
      }
    }

    if (!evidenceFlagged) {
      const { count: autoFlagCount } = await admin
        .from('audit_logs')
        .select('id', { count: 'exact', head: true })
        .eq('actor_id', parsed.data.reportedUserId)
        .eq('action', 'chat_message_flagged');
      if ((autoFlagCount ?? 0) >= 2) {
        evidenceFlagged = true;
      }
    }

    const [{ data: priorReports }, { count: strikeCount }] = await Promise.all([
      admin
        .from('reports')
        .select('reporter_id')
        .eq('reported_user_id', parsed.data.reportedUserId),
      admin
        .from('safety_strikes')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', parsed.data.reportedUserId),
    ]);

    const distinctReporters = new Set((priorReports ?? []).map((r) => r.reporter_id as string));
    distinctReporters.add(authUser.userId);

    const outcome = evaluateAutomatedSafetyOutcome({
      category: parsed.data.category,
      evidenceFlagged,
      distinctReportersCount: distinctReporters.size,
      activeStrikesCount: strikeCount ?? 0,
    });

    const reportStatus = outcome.strikeAction !== 'none' ? 'actioned' : 'open';
    const { data: insertedReport, error: reportErr } = await admin
      .from('reports')
      .insert({
        reporter_id: authUser.userId,
        reported_user_id: parsed.data.reportedUserId,
        context_type: parsed.data.contextType,
        match_id: parsed.data.matchId ?? null,
        message_id: verifiedMessageId,
        category: parsed.data.category,
        details: parsed.data.details?.trim() || null,
        priority: outcome.priority,
        status: reportStatus,
        auto_escalated: outcome.autoEscalate,
        evidence_flagged: evidenceFlagged,
        idempotency_key: parsed.data.idempotencyKey,
      })
      .select('id')
      .single();

    if (reportErr || !insertedReport) {
      return errorResponse('REPORT_FAILED', 'Unable to submit safety report.', 500);
    }

    if (outcome.strikeAction !== 'none') {
      const expiresAt =
        outcome.strikeAction === 'temp_suspension'
          ? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
          : null;

      await admin.from('safety_strikes').insert({
        user_id: parsed.data.reportedUserId,
        report_id: insertedReport.id,
        action: outcome.strikeAction,
        reason_code: outcome.reasonCode,
        expires_at: expiresAt,
        issued_by: 'automated_safety_workflow',
      });

      if (outcome.suspendAccount) {
        await admin
          .from('accounts')
          .update({
            status: 'suspended',
            is_verified: false,
            updated_at: new Date().toISOString(),
          })
          .eq('id', parsed.data.reportedUserId);

        await dispatchUserNotification({
          admin,
          userId: parsed.data.reportedUserId,
          kind: 'safety_update',
          actorUserId: null,
          title: 'Account safety restriction',
          body: 'Your account has been restricted under safety guidelines. Open Safety Center to view reason code and submit an appeal.',
          routeUrl: '/safety',
        });
      }
    }

    await admin.from('audit_logs').insert({
      actor_id: authUser.userId,
      actor_role: 'authenticated',
      action: outcome.autoEscalate ? 'safety_report_escalated' : 'safety_report_submitted',
      target_type: 'report',
      target_id: insertedReport.id as string,
      metadata: {
        category: parsed.data.category,
        priority: outcome.priority,
        strikeAction: outcome.strikeAction,
        preserveEvidence: outcome.preserveEvidence,
        evidenceFlagged,
      },
    });

    return jsonResponse({
      ok: true,
      reportId: insertedReport.id,
      priority: outcome.priority,
      status: reportStatus,
      autoEscalated: outcome.autoEscalate,
      blocked: shouldBlock,
    });
  } catch (err) {
    console.error('safety-report error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to submit safety report.', 500);
  }
});
