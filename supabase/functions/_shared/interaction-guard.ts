import type { SupabaseClient } from '@supabase/supabase-js';
import { isHiddenByStealth, type StealthRuleInput } from './drop-scoring.ts';

interface StealthRow {
  readonly user_id: string;
  readonly is_enabled: boolean;
  readonly hidden_user_ids: string[] | null;
  readonly hidden_college_ids: string[] | null;
  readonly hidden_grad_years: number[] | null;
  readonly hidden_branches: string[] | null;
}

function toStealthInput(row: StealthRow | null | undefined): StealthRuleInput | null {
  if (!row) return null;
  return {
    isEnabled: row.is_enabled,
    hiddenUserIds: row.hidden_user_ids ?? [],
    hiddenCollegeIds: row.hidden_college_ids ?? [],
    hiddenGradYears: row.hidden_grad_years ?? [],
    hiddenBranches: row.hidden_branches ?? [],
  };
}

/**
 * Checks whether viewerId and targetId are both verified, active, unblocked,
 * and not hidden from each other via stealth_rules.
 */
export async function checkInteractionAllowed(
  admin: SupabaseClient,
  viewerId: string,
  targetId: string
): Promise<boolean> {
  if (!viewerId || !targetId || viewerId === targetId) return false;

  const [{ data: accounts }, { data: profiles }, { data: blockRows }, { data: stealthRows }] =
    await Promise.all([
      admin
        .from('accounts')
        .select('id, is_verified, status')
        .in('id', [viewerId, targetId]),
      admin
        .from('profiles')
        .select('user_id, college_id, graduation_year, branch, is_complete, is_paused')
        .in('user_id', [viewerId, targetId]),
      admin
        .from('blocks')
        .select('blocker_id, blocked_id')
        .or(
          `and(blocker_id.eq.${viewerId},blocked_id.eq.${targetId}),and(blocker_id.eq.${targetId},blocked_id.eq.${viewerId})`
        )
        .limit(1),
      admin
        .from('stealth_rules')
        .select('user_id, is_enabled, hidden_user_ids, hidden_college_ids, hidden_grad_years, hidden_branches')
        .in('user_id', [viewerId, targetId]),
    ]);

  if ((blockRows ?? []).length > 0) return false;

  const accMap = new Map((accounts ?? []).map((a) => [a.id as string, a]));
  const viewerAcc = accMap.get(viewerId);
  const targetAcc = accMap.get(targetId);

  if (
    viewerAcc?.is_verified !== true ||
    viewerAcc?.status !== 'verified' ||
    targetAcc?.is_verified !== true ||
    targetAcc?.status !== 'verified'
  ) {
    return false;
  }

  const profMap = new Map((profiles ?? []).map((p) => [p.user_id as string, p]));
  const viewerProf = profMap.get(viewerId);
  const targetProf = profMap.get(targetId);

  if (!viewerProf || !targetProf) return false;
  if (!targetProf.is_complete || targetProf.is_paused) return false;

  const stealthMap = new Map((stealthRows ?? []).map((s) => [s.user_id as string, s as StealthRow]));
  const viewerStealth = toStealthInput(stealthMap.get(viewerId));
  const targetStealth = toStealthInput(stealthMap.get(targetId));

  if (
    isHiddenByStealth(
      {
        userId: targetId,
        collegeId: targetProf.college_id as string,
        graduationYear: targetProf.graduation_year as number,
        branch: (targetProf.branch as string | null) ?? null,
      },
      viewerStealth
    )
  ) {
    return false;
  }

  if (
    isHiddenByStealth(
      {
        userId: viewerId,
        collegeId: viewerProf.college_id as string,
        graduationYear: viewerProf.graduation_year as number,
        branch: (viewerProf.branch as string | null) ?? null,
      },
      targetStealth
    )
  ) {
    return false;
  }

  return true;
}
