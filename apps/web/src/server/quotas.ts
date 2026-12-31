import { and, eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type * as schema from "../db/schema";
import { usageQuotas } from "../db/schema";
import type { QuotaAction } from "../shared/domain";

export type PlanTier = "free" | "pro" | "admin";

export const DAILY_QUOTA_LIMITS: Record<PlanTier, Record<QuotaAction, number>> = {
  free: {
    rank_batch: 20,
    evaluate_job: 10,
    apply_kit: 2,
    chat_turn: 30,
  },
  pro: {
    rank_batch: 200,
    evaluate_job: 100,
    apply_kit: 25,
    chat_turn: 300,
  },
  admin: {
    rank_batch: 10_000,
    evaluate_job: 10_000,
    apply_kit: 1_000,
    chat_turn: 10_000,
  },
};

export const R2_FREE_TIER_GUARD = {
  /** Hard stop at 8 GB (80% of Cloudflare R2's 10 GB/mo permanent free tier) to prevent surprise bills. */
  maxTotalBytes: 8 * 1024 * 1024 * 1024,
  /** Structured warning threshold at 6 GB (60% of free tier). */
  warnTotalBytes: 6 * 1024 * 1024 * 1024,
  /** Max size of a single PDF or text artifact (5 MB). */
  maxSingleObjectBytes: 5 * 1024 * 1024,
  maxUserBytesByTier: {
    free: 25 * 1024 * 1024,
    pro: 250 * 1024 * 1024,
    admin: 1024 * 1024 * 1024,
  } satisfies Record<PlanTier, number>,
} as const;

export type R2BudgetResult =
  | { allowed: true; warn: boolean; remainingGlobalBytes: number }
  | { allowed: false; reason: "object_too_large" | "user_quota_exceeded" | "r2_free_tier_ceiling" };

export function evaluateR2StorageBudget(params: {
  totalStoredBytes: number;
  userStoredBytes: number;
  incomingBytes: number;
  planTier: PlanTier;
}): R2BudgetResult {
  if (params.incomingBytes > R2_FREE_TIER_GUARD.maxSingleObjectBytes) {
    return { allowed: false, reason: "object_too_large" };
  }
  const userCap = R2_FREE_TIER_GUARD.maxUserBytesByTier[params.planTier];
  if (params.userStoredBytes + params.incomingBytes > userCap) {
    return { allowed: false, reason: "user_quota_exceeded" };
  }
  const projectedTotal = params.totalStoredBytes + params.incomingBytes;
  if (projectedTotal > R2_FREE_TIER_GUARD.maxTotalBytes) {
    return { allowed: false, reason: "r2_free_tier_ceiling" };
  }
  return {
    allowed: true,
    warn: projectedTotal >= R2_FREE_TIER_GUARD.warnTotalBytes,
    remainingGlobalBytes: R2_FREE_TIER_GUARD.maxTotalBytes - projectedTotal,
  };
}

export function utcDayKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export async function getQuotaSnapshot(params: {
  db: DrizzleD1Database<typeof schema>;
  userId: string;
  planTier: PlanTier;
  now?: Date;
}): Promise<Record<QuotaAction, { used: number; limit: number; remaining: number }>> {
  const periodKey = utcDayKey(params.now);
  const rows = await params.db
    .select()
    .from(usageQuotas)
    .where(and(eq(usageQuotas.userId, params.userId), eq(usageQuotas.periodKey, periodKey)));

  const usedByAction = new Map<string, number>();
  for (const row of rows) {
    usedByAction.set(row.action, row.usedCount);
  }

  const limits = DAILY_QUOTA_LIMITS[params.planTier];
  const actions: QuotaAction[] = ["rank_batch", "evaluate_job", "apply_kit", "chat_turn"];
  const snapshot = {} as Record<QuotaAction, { used: number; limit: number; remaining: number }>;

  for (const action of actions) {
    const used = usedByAction.get(action) ?? 0;
    const limit = limits[action];
    snapshot[action] = { used, limit, remaining: Math.max(0, limit - used) };
  }
  return snapshot;
}

export async function consumeQuota(params: {
  db: DrizzleD1Database<typeof schema>;
  userId: string;
  planTier: PlanTier;
  action: QuotaAction;
  units?: number;
  now?: Date;
}): Promise<{ allowed: true; remaining: number } | { allowed: false; limit: number }> {
  const units = params.units ?? 1;
  const now = params.now ?? new Date();
  const periodKey = utcDayKey(now);
  const limit = DAILY_QUOTA_LIMITS[params.planTier][params.action];

  const existing = await params.db
    .select()
    .from(usageQuotas)
    .where(
      and(
        eq(usageQuotas.userId, params.userId),
        eq(usageQuotas.periodKey, periodKey),
        eq(usageQuotas.action, params.action),
      ),
    )
    .limit(1);

  const currentUsed = existing[0]?.usedCount ?? 0;
  if (currentUsed + units > limit) {
    return { allowed: false, limit };
  }

  if (existing[0]) {
    await params.db
      .update(usageQuotas)
      .set({ usedCount: currentUsed + units, updatedAt: now })
      .where(eq(usageQuotas.id, existing[0].id));
  } else {
    await params.db.insert(usageQuotas).values({
      id: crypto.randomUUID(),
      userId: params.userId,
      periodKey,
      action: params.action,
      usedCount: units,
      estimatedTokens: 0,
      updatedAt: now,
    });
  }

  return { allowed: true, remaining: limit - (currentUsed + units) };
}
