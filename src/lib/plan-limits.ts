/**
 * Client half of the plan-limits engine (#222): turn the API's 429
 * `plan_limit` responses into a soft upsell prompt instead of an error wall,
 * and let surfaces reflect limits before calling the API. Enforcement is
 * server-side only — everything here is UX.
 */
import { toast } from 'sonner';
import { getTranslator } from '@/i18n/translator';
import type { Messages } from '@/i18n/messages';

export interface PlanLimitPayload {
  error: 'plan_limit';
  metric: string;
  limit: number;
  used: number;
  requested: number;
  plan: string;
  upgrade: PlanUpgradeTarget;
}

export type PlanUpgradeTarget = 'cloud' | 'plus' | 'byok' | null;

export function recommendedUpgrade(plan: string, byok = false): PlanUpgradeTarget {
  if (byok) return null;
  if (plan === 'free') return 'cloud';
  if (plan === 'cloud') return 'plus';
  if (plan === 'plus') return 'byok';
  return null;
}

export function phraseSelectionLimitPayload(
  entitlements: {
    plan: string;
    byok: boolean;
    limits: Record<string, number | null>;
  },
  requestedWords: number,
): PlanLimitPayload | null {
  const limit = entitlements.limits.phraseSelectionWords;
  if (typeof limit !== 'number' || requestedWords <= limit) return null;
  return {
    error: 'plan_limit',
    metric: 'phraseSelectionWords',
    limit,
    used: 0,
    requested: requestedWords,
    plan: entitlements.plan,
    upgrade: recommendedUpgrade(entitlements.plan, entitlements.byok),
  };
}

export function planLimitAction(
  upgrade: PlanUpgradeTarget,
  metric?: string,
): { label: string; href: string } | null {
  const t = getTranslator('billing.planLimit.action');
  if (upgrade === 'cloud') return { label: t('cloud'), href: '/subscribe' };
  if (upgrade === 'byok' && (!metric || BYOK_AI_METRICS.has(metric))) {
    return { label: t('byok'), href: '/settings#byok' };
  }

  // Safe Cloud → Plus subscription mutation is not implemented yet. Keep the
  // recommendation in the copy, but never start a second subscription from a
  // limit toast.
  return null;
}

const BYOK_AI_METRICS = new Set([
  'phraseSelectionWords',
  'llmRequestsPerMonth',
  'wordGlossesPerMonth',
  'phraseTranslationsPerDay',
  'contextTranslationsPerDay',
]);

function formatBytes(bytes: number): string {
  const t = getTranslator('billing.planLimit.size');
  if (bytes >= 1024 * 1024) return t('mebibytes', { value: bytes / (1024 * 1024) });
  if (bytes >= 1024) return t('kibibytes', { value: bytes / 1024 });
  return t('bytes', { value: bytes });
}

export function planLimitUpgradeLine(metric: string, upgrade: PlanUpgradeTarget): string {
  const t = getTranslator('billing.planLimit.upgrade');
  if (upgrade === 'cloud') {
    return BYOK_AI_METRICS.has(metric) ? t('cloudOrKey') : t('cloud');
  }
  if (upgrade === 'plus') return t('plus');
  if (upgrade === 'byok' && BYOK_AI_METRICS.has(metric)) return t('byok');
  return '';
}

type LimitMetric = keyof Messages['billing']['planLimit']['metrics'];

/**
 * The title and the body of the prompt for one limit. Each metric that has its
 * own text is a key below `billing.planLimit.metrics` in the message catalogue.
 * Each body gets the same values, and uses the values that it names.
 */
export function planLimitCopy(payload: PlanLimitPayload): { title: string; body: string } {
  const t = getTranslator('billing.planLimit');
  const metric = payload.metric as LimitMetric;
  if (!t.has(`metrics.${metric}.title`)) {
    return { title: t('fallback.title'), body: t('fallback.body') };
  }
  const body = t as unknown as (key: string, values: Record<string, string | number>) => string;
  return {
    title: t(`metrics.${metric}.title`),
    body: body(`metrics.${metric}.body`, {
      limit: payload.limit,
      used: payload.used,
      size: formatBytes(payload.limit),
    }),
  };
}

// One prompt per few seconds, app-wide: a burst of limited calls (e.g. a
// failing import loop) must not stack toasts.
let lastToastAt = 0;

export function showPlanLimitToast(payload: PlanLimitPayload): void {
  const now = Date.now();
  if (now - lastToastAt < 5000) return;
  lastToastAt = now;

  const copy = planLimitCopy(payload);
  const upgradeLine = planLimitUpgradeLine(payload.metric, payload.upgrade);
  const action = planLimitAction(payload.upgrade, payload.metric);

  toast.warning(copy.title, {
    description: `${copy.body} ${upgradeLine}`.trim(),
    action: action
      ? {
          label: action.label,
          onClick: () => {
            window.location.href = action.href;
          },
        }
      : undefined,
    duration: 8000,
  });
}

/**
 * Inspect a 429 response; when it is a plan_limit, show the upsell prompt.
 * Reads a clone so callers can still consume the body. Fire-and-forget.
 */
export function interceptPlanLimit(res: Response): void {
  if (res.status !== 429) return;
  res
    .clone()
    .json()
    .then((body: unknown) => {
      if (body && typeof body === 'object' && (body as { error?: string }).error === 'plan_limit') {
        showPlanLimitToast(body as PlanLimitPayload);
      }
    })
    .catch(() => {
      /* non-JSON 429 — not ours */
    });
}
