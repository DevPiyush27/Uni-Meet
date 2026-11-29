import { z } from 'zod';
import { requireAdminWithMfa } from '../_shared/admin-auth.ts';
import { errorResponse, jsonResponse } from '../_shared/http.ts';
import { dispatchUserNotification } from '../_shared/notifications.ts';
import {
  createServiceClients,
  getServerConfig,
  handlePreflight,
  normalizeSignedStorageUrl,
} from '../_shared/server.ts';

const AdminActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('summary') }),
  z.object({
    action: z.literal('list_queue'),
    status: z.enum(['open', 'in_review', 'actioned', 'dismissed']).optional(),
    limit: z.number().int().min(1).max(20).optional(),
  }),
  z.object({
    action: z.literal('list_appeals'),
    limit: z.number().int().min(1).max(20).optional(),
  }),
  z.object({
    action: z.literal('review_media_unblur'),
    reportId: z.string().uuid(),
    reportedUserId: z.string().uuid(),
  }),
  z.object({
    action: z.literal('resolve_report'),
    reportId: z.string().uuid().optional(),
    strikeId: z.string().uuid().optional(),
    decision: z.enum(['dismiss', 'warn', 'temp_suspend', 'permanent_ban', 'overturn_appeal']),
    reasonCode: z.string().min(3).max(80).regex(/^[A-Za-z0-9_:-]+$/),
  }),
  z.object({
    action: z.literal('list_audit_logs'),
    limit: z.number().int().min(1).max(25).optional(),
  }),
  z.object({
    action: z.literal('manage_role'),
    targetUserId: z.string().uuid(),
    role: z.enum(['moderator', 'admin']),
    isActive: z.boolean(),
  }),
]);

Deno.serve(async (req: Request) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;

  try {
    const cfg = getServerConfig();
    const { admin } = createServiceClients(cfg);

    const rawBody = await req.json().catch(() => ({ action: 'summary' }));
    const parsed = AdminActionSchema.safeParse(rawBody ?? { action: 'summary' });
    if (!parsed.success) {
      return errorResponse('INVALID_INPUT', 'Invalid admin console request payload.', 400);
    }

    const requiredRole = parsed.data.action === 'manage_role' ? 'admin' : 'moderator';
    const adminCtx = await requireAdminWithMfa({ req, admin, requiredRole });
    if (adminCtx instanceof Response) return adminCtx;

    const todayKey = new Date().toISOString().slice(0, 10);

    if (parsed.data.action === 'summary') {
      const [
        { count: p1OpenCount },
        { count: p2OpenCount },
        { count: p3OpenCount },
        { count: appealsPendingCount },
        { count: verifiedUsersCount },
        { count: suspendedUsersCount },
        { count: activeMatchesCount },
        { count: totalMessagesCount },
        { count: deletionsCompletedCount },
        { data: rollups },
      ] = await Promise.all([
        admin
          .from('reports')
          .select('id', { count: 'exact', head: true })
          .in('status', ['open', 'in_review'])
          .eq('priority', 1),
        admin
          .from('reports')
          .select('id', { count: 'exact', head: true })
          .in('status', ['open', 'in_review'])
          .eq('priority', 2),
        admin
          .from('reports')
          .select('id', { count: 'exact', head: true })
          .in('status', ['open', 'in_review'])
          .eq('priority', 3),
        admin
          .from('safety_strikes')
          .select('id', { count: 'exact', head: true })
          .eq('appeal_status', 'submitted'),
        admin
          .from('accounts')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'verified')
          .eq('is_verified', true),
        admin
          .from('accounts')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'suspended'),
        admin
          .from('matches')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'active'),
        admin.from('messages').select('id', { count: 'exact', head: true }),
        admin
          .from('account_deletion_requests')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'completed'),
        admin
          .from('telemetry_rollups')
          .select('metric_date, metric_key, metric_value')
          .order('metric_date', { ascending: false })
          .limit(30),
      ]);

      await admin.from('audit_logs').insert({
        actor_id: adminCtx.userId,
        actor_role: adminCtx.role,
        action: 'admin_observability_viewed',
        target_type: 'observability',
        target_id: todayKey,
        metadata: {},
      });

      return jsonResponse({
        ok: true,
        role: adminCtx.role,
        metrics: {
          p1OpenReports: p1OpenCount ?? 0,
          p2OpenReports: p2OpenCount ?? 0,
          p3OpenReports: p3OpenCount ?? 0,
          appealsPending: appealsPendingCount ?? 0,
          verifiedUsers: verifiedUsersCount ?? 0,
          suspendedUsers: suspendedUsersCount ?? 0,
          activeMatches: activeMatchesCount ?? 0,
          totalMessages: totalMessagesCount ?? 0,
          deletionsCompleted: deletionsCompletedCount ?? 0,
        },
        rollups: rollups ?? [],
      });
    }

    if (parsed.data.action === 'list_queue') {
      const limit = parsed.data.limit ?? 20;
      const statusFilter = parsed.data.status ? [parsed.data.status] : ['open', 'in_review'];

      const { data: reports } = await admin
        .from('reports')
        .select(
          'id, reported_user_id, context_type, category, priority, status, auto_escalated, evidence_flagged, created_at'
        )
        .in('status', statusFilter)
        .order('priority', { ascending: true })
        .order('created_at', { ascending: true })
        .limit(limit);

      const reportedIds = Array.from(
        new Set((reports ?? []).map((r) => r.reported_user_id as string))
      );

      const [{ data: profiles }, { data: photoCounts }] = await Promise.all([
        reportedIds.length
          ? admin
              .from('profiles')
              .select('user_id, display_name, colleges(display_name)')
              .in('user_id', reportedIds)
          : { data: [] },
        reportedIds.length
          ? admin
              .from('profile_photos')
              .select('user_id')
              .in('user_id', reportedIds)
          : { data: [] },
      ]);

      const profMap = new Map((profiles ?? []).map((p) => [p.user_id as string, p]));
      const mediaUsers = new Set((photoCounts ?? []).map((p) => p.user_id as string));

      await admin.from('audit_logs').insert({
        actor_id: adminCtx.userId,
        actor_role: adminCtx.role,
        action: 'admin_queue_viewed',
        target_type: 'reports',
        target_id: null,
        metadata: { count: (reports ?? []).length, statusFilter },
      });

      return jsonResponse({
        ok: true,
        queue: (reports ?? []).map((r) => {
          const p = profMap.get(r.reported_user_id as string) as
            | { display_name?: string; colleges?: { display_name?: string } | null }
            | undefined;
          return {
            reportId: r.id,
            reportedUserId: r.reported_user_id,
            reportedDisplayName: p?.display_name ?? 'Account',
            reportedUniversityName: p?.colleges?.display_name ?? 'Verified University',
            contextType: r.context_type,
            category: r.category,
            priority: r.priority,
            status: r.status,
            autoEscalated: r.auto_escalated,
            evidenceFlagged: r.evidence_flagged,
            blurByDefault: true,
            hasMedia: mediaUsers.has(r.reported_user_id as string),
            createdAt: r.created_at,
          };
        }),
      });
    }

    if (parsed.data.action === 'list_appeals') {
      const limit = parsed.data.limit ?? 20;
      const { data: strikes } = await admin
        .from('safety_strikes')
        .select('id, user_id, action, reason_code, appeal_status, appeal_reason, appealed_at')
        .eq('appeal_status', 'submitted')
        .order('appealed_at', { ascending: true })
        .limit(limit);

      return jsonResponse({
        ok: true,
        appeals: (strikes ?? []).map((s) => ({
          strikeId: s.id,
          userId: s.user_id,
          action: s.action,
          reasonCode: s.reason_code,
          appealStatus: s.appeal_status,
          appealReason: s.appeal_reason,
          appealedAt: s.appealed_at,
        })),
      });
    }

    if (parsed.data.action === 'review_media_unblur') {
      const { data: report } = await admin
        .from('reports')
        .select('id, reported_user_id')
        .eq('id', parsed.data.reportId)
        .eq('reported_user_id', parsed.data.reportedUserId)
        .maybeSingle();

      if (!report) {
        return errorResponse('REPORT_NOT_FOUND', 'Report/target pair not found.', 404);
      }

      const { data: photos } = await admin
        .from('profile_photos')
        .select('id, position, storage_path, moderation_status')
        .eq('user_id', parsed.data.reportedUserId)
        .order('position');

      const signedPhotos = await Promise.all(
        (photos ?? []).map(async (photo) => {
          const { data: signed } = await admin.storage
            .from('profile-photos')
            .createSignedUrl(photo.storage_path as string, 60);
          return {
            id: photo.id,
            position: photo.position,
            moderationStatus: photo.moderation_status,
            signedUrl: signed?.signedUrl
              ? normalizeSignedStorageUrl(signed.signedUrl, req, cfg.isLocalDev)
              : null,
          };
        })
      );

      await admin.from('audit_logs').insert({
        actor_id: adminCtx.userId,
        actor_role: adminCtx.role,
        action: 'admin_media_unblurred',
        target_type: 'user',
        target_id: parsed.data.reportedUserId,
        metadata: { reportId: parsed.data.reportId, photoCount: signedPhotos.length },
      });

      return jsonResponse({ ok: true, photos: signedPhotos });
    }

    if (parsed.data.action === 'resolve_report') {
      const nowIso = new Date().toISOString();

      if (parsed.data.decision === 'overturn_appeal') {
        if (!parsed.data.strikeId) {
          return errorResponse('INVALID_INPUT', 'strikeId is required to overturn an appeal.', 400);
        }

        const { data: strike } = await admin
          .from('safety_strikes')
          .select('id, user_id, report_id, appeal_status')
          .eq('id', parsed.data.strikeId)
          .maybeSingle();

        if (!strike) {
          return errorResponse('STRIKE_NOT_FOUND', 'Safety strike not found.', 404);
        }

        const { data: acc } = await admin
          .from('accounts')
          .select('email_hash')
          .eq('id', strike.user_id)
          .maybeSingle();

        await Promise.all([
          admin
            .from('safety_strikes')
            .update({ appeal_status: 'overturned' })
            .eq('id', strike.id),
          admin
            .from('accounts')
            .update({ status: 'verified', is_verified: true, updated_at: nowIso })
            .eq('id', strike.user_id),
          acc?.email_hash
            ? admin.from('safety_ban_ledger').delete().eq('email_hash', acc.email_hash)
            : Promise.resolve(),
          dispatchUserNotification({
            admin,
            userId: strike.user_id as string,
            kind: 'safety_update',
            actorUserId: null,
            title: 'Appeal approved',
            body: 'Your safety appeal was reviewed and your account has been restored.',
            routeUrl: '/safety',
          }),
          admin.from('audit_logs').insert({
            actor_id: adminCtx.userId,
            actor_role: adminCtx.role,
            action: 'admin_appeal_overturned',
            target_type: 'safety_strike',
            target_id: strike.id as string,
            metadata: { reasonCode: parsed.data.reasonCode },
          }),
        ]);

        return jsonResponse({ ok: true, status: 'overturned', strikeId: strike.id });
      }

      if (!parsed.data.reportId) {
        return errorResponse('INVALID_INPUT', 'reportId is required.', 400);
      }

      const { data: report } = await admin
        .from('reports')
        .select('id, reported_user_id, category')
        .eq('id', parsed.data.reportId)
        .maybeSingle();

      if (!report) {
        return errorResponse('REPORT_NOT_FOUND', 'Report not found.', 404);
      }

      const targetUserId = report.reported_user_id as string;
      const isDismiss = parsed.data.decision === 'dismiss';
      const nextReportStatus = isDismiss ? 'dismissed' : 'actioned';

      await admin
        .from('reports')
        .update({ status: nextReportStatus, updated_at: nowIso })
        .eq('id', report.id);

      if (!isDismiss) {
        const strikeAction =
          parsed.data.decision === 'warn'
            ? 'warning'
            : parsed.data.decision === 'temp_suspend'
              ? 'temp_suspension'
              : 'permanent_ban';

        const expiresAt =
          strikeAction === 'temp_suspension'
            ? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
            : null;

        await admin.from('safety_strikes').insert({
          user_id: targetUserId,
          report_id: report.id,
          action: strikeAction,
          reason_code: parsed.data.reasonCode,
          expires_at: expiresAt,
          issued_by: adminCtx.userId,
        });

        if (strikeAction === 'temp_suspension' || strikeAction === 'permanent_ban') {
          await admin
            .from('accounts')
            .update({ status: 'suspended', is_verified: false, updated_at: nowIso })
            .eq('id', targetUserId);

          if (strikeAction === 'permanent_ban') {
            const { data: acc } = await admin
              .from('accounts')
              .select('email_hash')
              .eq('id', targetUserId)
              .maybeSingle();
            if (acc?.email_hash) {
              await admin.from('safety_ban_ledger').upsert(
                {
                  email_hash: acc.email_hash as string,
                  reason_code: parsed.data.reasonCode,
                },
                { onConflict: 'email_hash' }
              );
            }
          }

          await dispatchUserNotification({
            admin,
            userId: targetUserId,
            kind: 'safety_update',
            actorUserId: null,
            title: 'Account safety notice',
            body: 'Your account has been restricted after moderation review. View Safety Center for details.',
            routeUrl: '/safety',
          });
        }
      }

      await Promise.all([
        admin.rpc('increment_telemetry_rollup', {
          p_metric_date: todayKey,
          p_metric_key: 'reports_actioned',
          p_delta: 1,
        }),
        admin.from('audit_logs').insert({
          actor_id: adminCtx.userId,
          actor_role: adminCtx.role,
          action: `admin_report_${parsed.data.decision}`,
          target_type: 'report',
          target_id: report.id as string,
          metadata: {
            reasonCode: parsed.data.reasonCode,
            decision: parsed.data.decision,
          },
        }),
      ]);

      return jsonResponse({
        ok: true,
        reportId: report.id,
        status: nextReportStatus,
        decision: parsed.data.decision,
      });
    }

    if (parsed.data.action === 'list_audit_logs') {
      const limit = parsed.data.limit ?? 20;
      const { data: logs } = await admin
        .from('audit_logs')
        .select('id, actor_role, action, target_type, target_id, metadata, created_at')
        .order('created_at', { ascending: false })
        .limit(limit);

      return jsonResponse({
        ok: true,
        logs: logs ?? [],
      });
    }

    // manage_role (admin role required)
    await admin.from('admin_roles').upsert(
      {
        user_id: parsed.data.targetUserId,
        role: parsed.data.role,
        is_active: parsed.data.isActive,
        granted_by: adminCtx.userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' }
    );

    await admin.from('audit_logs').insert({
      actor_id: adminCtx.userId,
      actor_role: adminCtx.role,
      action: 'admin_role_updated',
      target_type: 'user',
      target_id: parsed.data.targetUserId,
      metadata: { role: parsed.data.role, isActive: parsed.data.isActive },
    });

    return jsonResponse({
      ok: true,
      targetUserId: parsed.data.targetUserId,
      role: parsed.data.role,
      isActive: parsed.data.isActive,
    });
  } catch (err) {
    console.error('admin-console error:', err instanceof Error ? err.message : 'unknown');
    return errorResponse('INTERNAL_ERROR', 'Unable to process admin console request.', 500);
  }
});
