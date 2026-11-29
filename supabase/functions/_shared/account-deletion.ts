import type { SupabaseClient } from '@supabase/supabase-js';
import {
  hashIdentifier,
  sendTransactionalEmail,
  type ServerConfig,
} from './server.ts';

export async function executeFullAccountDeletion(params: {
  admin: SupabaseClient;
  cfg: ServerConfig;
  userId: string;
  email: string;
  source: 'in_app' | 'web_portal' | 'admin_compliance';
  reason?: string | null;
  idempotencyKey: string;
}): Promise<{
  deletionRequestId: string;
  deletedStorageObjects: number;
  alreadyCompleted: boolean;
}> {
  const { admin, cfg, userId, email, source, reason = null, idempotencyKey } = params;
  const emailHash = await hashIdentifier(cfg.hmacSecret, 'email', email);

  const { data: existingReq } = await admin
    .from('account_deletion_requests')
    .select('id, status, deleted_storage_objects')
    .eq('email_hash', emailHash)
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();

  if (existingReq && existingReq.status === 'completed') {
    return {
      deletionRequestId: existingReq.id as string,
      deletedStorageObjects: (existingReq.deleted_storage_objects as number) ?? 0,
      alreadyCompleted: true,
    };
  }

  const { data: reqRow, error: insertReqErr } = await admin
    .from('account_deletion_requests')
    .upsert(
      {
        user_id: userId,
        email_hash: emailHash,
        source,
        reason: reason?.trim() || null,
        status: 'processing',
        idempotency_key: idempotencyKey,
      },
      { onConflict: 'email_hash,idempotency_key' }
    )
    .select('id')
    .single();

  if (insertReqErr || !reqRow) {
    throw new Error('Unable to initialize account deletion request.');
  }

  const deletionRequestId = reqRow.id as string;
  const nowIso = new Date().toISOString();

  // Step 1: Hide profile and deactivate account immediately
  await Promise.all([
    admin
      .from('profiles')
      .update({ is_complete: false, is_paused: true, updated_at: nowIso })
      .eq('user_id', userId),
    admin
      .from('accounts')
      .update({ status: 'deleted', is_verified: false, updated_at: nowIso })
      .eq('id', userId),
  ]);

  // Step 2: Retain minimal hashed ban marker if permanently banned (prevents delete-to-evade-ban)
  const { data: permBan } = await admin
    .from('safety_strikes')
    .select('reason_code')
    .eq('user_id', userId)
    .eq('action', 'permanent_ban')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  let banLedgerPreserved = false;
  if (permBan?.reason_code) {
    await admin.from('safety_ban_ledger').upsert(
      {
        email_hash: emailHash,
        reason_code: permBan.reason_code as string,
      },
      { onConflict: 'email_hash' }
    );
    banLedgerPreserved = true;
  }

  // Step 3: Remove all private storage objects under profile-photos/<userId>/
  let deletedStorageObjects = 0;
  const { data: storageFiles } = await admin.storage
    .from('profile-photos')
    .list(userId, { limit: 100 });

  if (storageFiles && storageFiles.length > 0) {
    const objectPaths = storageFiles
      .filter((f) => f.name)
      .map((f) => `${userId}/${f.name}`);
    if (objectPaths.length > 0) {
      await admin.storage.from('profile-photos').remove(objectPaths);
      deletedStorageObjects = objectPaths.length;
    }
  }

  // Step 4: Hard-purge user records and delete auth user (cascades remaining FKs)
  await Promise.all([
    admin.from('messages').delete().or(`sender_id.eq.${userId},recipient_id.eq.${userId}`),
    admin.from('matches').delete().or(`user_low.eq.${userId},user_high.eq.${userId}`),
    admin.from('likes').delete().or(`sender_id.eq.${userId},recipient_id.eq.${userId}`),
    admin.from('crushes').delete().or(`sender_id.eq.${userId},recipient_id.eq.${userId}`),
    admin.from('drop_items').delete().or(`viewer_id.eq.${userId},candidate_id.eq.${userId}`),
    admin.from('weekly_drops').delete().eq('user_id', userId),
    admin.from('notifications').delete().or(`user_id.eq.${userId},actor_user_id.eq.${userId}`),
    admin.from('notification_preferences').delete().eq('user_id', userId),
    admin.from('push_tokens').delete().eq('user_id', userId),
    admin.from('profile_photos').delete().eq('user_id', userId),
    admin.from('profile_prompts').delete().eq('user_id', userId),
    admin.from('profile_interests').delete().eq('user_id', userId),
    admin.from('profiles').delete().eq('user_id', userId),
    admin.from('discovery_preferences').delete().eq('user_id', userId),
    admin.from('stealth_rules').delete().eq('user_id', userId),
    admin.from('blocks').delete().or(`blocker_id.eq.${userId},blocked_id.eq.${userId}`),
    admin.from('verification_attempts').delete().eq('user_id', userId),
    admin.from('user_consents').delete().eq('user_id', userId),
    admin.from('accounts_private').delete().eq('user_id', userId),
    admin.from('otp_challenges').delete().eq('email_hash', emailHash),
  ]);

  const { error: authDelErr } = await admin.auth.admin.deleteUser(userId);
  if (authDelErr) {
    await admin
      .from('account_deletion_requests')
      .update({ status: 'failed' })
      .eq('id', deletionRequestId);
    throw new Error('Unable to remove authentication identity cleanly.');
  }

  const completedAt = new Date().toISOString();
  await Promise.all([
    admin
      .from('account_deletion_requests')
      .update({
        user_id: null,
        status: 'completed',
        deleted_storage_objects: deletedStorageObjects,
        completed_at: completedAt,
      })
      .eq('id', deletionRequestId),
    admin.rpc('increment_telemetry_rollup', {
      p_metric_date: completedAt.slice(0, 10),
      p_metric_key: 'deletions_completed',
      p_delta: 1,
    }),
    admin.from('audit_logs').insert({
      actor_id: null,
      actor_role: 'service_role',
      action: 'account_hard_deleted',
      target_type: 'deletion_request',
      target_id: deletionRequestId,
      metadata: {
        source,
        deletedStorageObjects,
        banLedgerPreserved,
      },
    }),
  ]);

  // Step 5: Send non-PII erasure confirmation email cleanly
  await sendTransactionalEmail(
    email,
    'Your Uni-Meet account has been deleted',
    `Your Uni-Meet account and associated profile, photos, likes, crushes, and messages have been permanently deleted (Request ID: ${deletionRequestId}).`,
    cfg.isLocalDev
  ).catch(() => undefined);

  return {
    deletionRequestId,
    deletedStorageObjects,
    alreadyCompleted: false,
  };
}
