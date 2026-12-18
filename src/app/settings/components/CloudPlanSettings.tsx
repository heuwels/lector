'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useFormatter, useTranslations } from '@/i18n';
import {
  applyPlanChange,
  createCustomerPortalSession,
  fetchBillingStatus,
  previewPlanChange,
  type BillingMoney,
  type BillingPrice,
  type BillingStatus,
  type PlanChangePreview,
} from '@/lib/billing';
import {
  getEntitlements,
  invalidateEntitlementsCache,
  type ClientEntitlements,
} from '@/lib/data-layer';

/** The whole amount and the currency of a Paddle amount in minor units. */
function majorUnits(money: BillingMoney | null): { amount: number; currency: string } | null {
  if (!money) return null;
  const amount = Number(money.amount);
  if (!Number.isFinite(amount)) return null;
  const digits =
    new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: money.currencyCode,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  return { amount: amount / 10 ** digits, currency: money.currencyCode };
}

const BILLING_ERRORS = {
  subscription_past_due: 'pastDue',
  subscription_ambiguous: 'ambiguous',
  plan_already_current: 'alreadyCurrent',
} as const;

function billingErrorKey(error: string) {
  return Object.hasOwn(BILLING_ERRORS, error)
    ? BILLING_ERRORS[error as keyof typeof BILLING_ERRORS]
    : 'generic';
}

export default function CloudPlanSettings() {
  const t = useTranslations('billing.cloudPlan');
  const tPlans = useTranslations('billing.plans');
  const format = useFormatter();

  const limitLabel = (value: number | null | undefined, fallback: number): string => {
    if (value === null) return t('unlimited');
    return format.number(typeof value === 'number' ? value : fallback);
  };

  const formatMoney = (money: BillingMoney | null): string | null => {
    if (!money) return null;
    try {
      const major = majorUnits(money);
      if (!major) return null;
      return format.number(major.amount, { style: 'currency', currency: major.currency });
    } catch {
      return `${money.amount} ${money.currencyCode}`;
    }
  };

  /** The trial end date in UTC, so it matches the date in the renewal notice. */
  const trialEndLabel = (iso: string): string =>
    format.dateTime(new Date(iso), { dateStyle: 'long', timeZone: 'UTC' });

  const [billing, setBilling] = useState<BillingStatus | null>(null);
  const [entitlements, setEntitlements] = useState<ClientEntitlements | null>(null);
  const [openingPortal, setOpeningPortal] = useState(false);
  const [selectedPriceId, setSelectedPriceId] = useState('');
  const [preview, setPreview] = useState<PlanChangePreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [pendingTarget, setPendingTarget] = useState<BillingPrice | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchBillingStatus(), getEntitlements()]).then(
      ([nextBilling, nextEntitlements]) => {
        if (cancelled) return;
        setBilling(nextBilling);
        setEntitlements(nextEntitlements);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const currentSubscription = billing?.management?.subscription ?? null;
  const changes = (billing?.checkout.prices ?? [])
    .filter(
      (price) =>
        !currentSubscription ||
        price.plan !== currentSubscription.plan ||
        price.cycle !== currentSubscription.cycle,
    )
    .sort((a, b) => {
      if (currentSubscription) {
        const aSamePlan = a.plan === currentSubscription.plan ? 0 : 1;
        const bSamePlan = b.plan === currentSubscription.plan ? 0 : 1;
        if (aSamePlan !== bSamePlan) return aSamePlan - bSamePlan;
      }
      if (a.cycle !== b.cycle) return a.cycle === 'year' ? -1 : 1;
      return a.plan.localeCompare(b.plan);
    });
  // Deliberately NOT pre-selected: the first option is whatever the sort ranks
  // highest (the same-plan annual upsell), and a <select> showing it reads as a
  // statement of the current plan rather than an offer. A monthly member saw
  // "Cloud Plus — annual" here and reported their plan had changed. The
  // placeholder keeps the control silent until the member picks a plan.
  const effectiveSelectedPriceId = changes.some((price) => price.id === selectedPriceId)
    ? selectedPriceId
    : '';
  const activePreview =
    preview && changes.some((price) => price.id === preview.target.id) ? preview : null;

  useEffect(() => {
    if (!pendingTarget) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const poll = async (attempt: number) => {
      const nextBilling = await fetchBillingStatus();
      if (cancelled) return;
      if (nextBilling) setBilling(nextBilling);
      const next = nextBilling?.management?.subscription;
      if (next?.plan === pendingTarget.plan && next.cycle === pendingTarget.cycle) {
        invalidateEntitlementsCache();
        const nextEntitlements = await getEntitlements();
        if (cancelled) return;
        if (nextEntitlements) setEntitlements(nextEntitlements);
        setPendingTarget(null);
        toast.success(t('updated'));
        return;
      }
      if (attempt < 30) timer = setTimeout(() => void poll(attempt + 1), 2_000);
    };

    timer = setTimeout(() => void poll(1), 2_000);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [pendingTarget, t]);

  async function openPortal() {
    if (openingPortal) return;
    setOpeningPortal(true);
    const result = await createCustomerPortalSession();
    if (!result.ok) {
      setOpeningPortal(false);
      toast.error(t(`errors.${billingErrorKey(result.error)}`));
      return;
    }
    window.location.assign(result.value.url);
  }

  async function reviewChange() {
    if (!effectiveSelectedPriceId || previewing) return;
    setPreviewing(true);
    const result = await previewPlanChange(effectiveSelectedPriceId);
    setPreviewing(false);
    if (!result.ok) {
      toast.error(t(`errors.${billingErrorKey(result.error)}`));
      return;
    }
    setPreview(result.value);
  }

  async function confirmChange() {
    if (!activePreview || applying) return;
    setApplying(true);
    const result = await applyPlanChange(activePreview.target.id);
    setApplying(false);
    if (!result.ok) {
      toast.error(t(`errors.${billingErrorKey(result.error)}`));
      return;
    }
    setPreview(null);
    setPendingTarget(result.value.target);
    toast.success(t('accepted'));
  }

  const plan = entitlements?.plan;
  const lapsed =
    plan === 'free' && billing !== null && !billing.subscriptionActive && billing.status !== 'none';

  return (
    <section id="plan" className="panel p-6" data-testid="cloud-plan-settings">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-foreground">{t('heading')}</h2>
          <p className="mt-1 text-sm text-muted-foreground" data-testid="cloud-plan-current">
            {plan
              ? currentSubscription && currentSubscription.plan === plan
                ? t('activeWithCycle', { plan: tPlans(plan), cycle: currentSubscription.cycle })
                : t('active', { plan: tPlans(plan) })
              : t('loading')}
          </p>
        </div>
        {plan && (
          <div className="flex flex-wrap justify-end gap-2">
            <span className="rounded-full bg-[var(--primary-soft)] px-3 py-1 text-xs font-semibold text-primary">
              {tPlans(plan)}
            </span>
            {entitlements.byok && (
              <span className="rounded-full bg-muted px-3 py-1 text-xs font-semibold text-muted-foreground">
                {t('ownKey')}
              </span>
            )}
          </div>
        )}
      </div>

      {entitlements && plan === 'free' && (
        <div className="mt-4 space-y-3 text-sm text-muted-foreground">
          {lapsed && (
            <p className="rounded-lg border border-border bg-[var(--primary-soft)] p-3 text-foreground">
              {t('lapsed')}
            </p>
          )}
          <p>{t('freeSummary')}</p>
          <p className="text-xs">
            {t('libraryAllowance', {
              collections: limitLabel(entitlements.limits.maxCollections, 10),
              lessons: limitLabel(entitlements.limits.maxLessons, 200),
              journalWords: limitLabel(entitlements.limits.journalWordsPerMonth, 1000),
            })}
          </p>
          <p className="text-xs">{t('fairUse')}</p>
          {entitlements.byok ? (
            <p className="text-xs">{t('byokActive')}</p>
          ) : (
            <p className="text-xs">
              {t('managedAllowance', {
                glosses: limitLabel(entitlements.limits.wordGlossesPerMonth, 1000),
                phrases: limitLabel(entitlements.limits.phraseTranslationsPerDay, 10),
                context: limitLabel(entitlements.limits.contextTranslationsPerDay, 10),
              })}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button type="button" onClick={() => (window.location.href = '/subscribe')}>
              {t('comparePlans')}
            </Button>
            <a href="#byok" className="text-sm font-medium text-primary hover:underline">
              {t('bringKey')}
            </a>
            {billing?.management?.customerPortal && (
              <Button type="button" variant="ghost" onClick={openPortal} disabled={openingPortal}>
                {openingPortal ? t('openingPaddle') : t('billingHistory')}
              </Button>
            )}
          </div>
        </div>
      )}

      {plan && plan !== 'free' && (
        <div className="mt-4 space-y-4 text-sm text-muted-foreground">
          <p>{t('paidSummary')}</p>

          {pendingTarget && (
            <p className="rounded-lg border border-border bg-[var(--primary-soft)] p-3 text-foreground">
              {t('changePending', {
                plan: tPlans(pendingTarget.plan),
                cycle: pendingTarget.cycle,
              })}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            {billing?.management?.customerPortal && (
              <Button type="button" onClick={openPortal} disabled={openingPortal}>
                {openingPortal ? t('openingPaddle') : t('manageBilling')}
              </Button>
            )}
            <span className="text-xs">{t('paddleNote')}</span>
          </div>

          {currentSubscription?.canChange && changes.length > 0 && !pendingTarget && (
            <div className="space-y-3 rounded-lg border border-border p-4">
              <div>
                <h3 className="font-medium text-foreground">{t('change.heading')}</h3>
                <p className="mt-1 text-xs" data-testid="billing-change-intro">
                  {t('change.intro', {
                    plan: tPlans(currentSubscription.plan),
                    cycle: currentSubscription.cycle,
                  })}
                </p>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <select
                  value={effectiveSelectedPriceId}
                  onChange={(event) => {
                    setSelectedPriceId(event.target.value);
                    setPreview(null);
                  }}
                  className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                  data-testid="billing-change-price"
                  aria-label={t('change.select')}
                >
                  <option value="">{t('change.placeholder')}</option>
                  {changes.map((price) => (
                    <option key={price.id} value={price.id}>
                      {t('change.option', { plan: tPlans(price.plan), cycle: price.cycle })}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  variant="outline"
                  onClick={reviewChange}
                  disabled={!effectiveSelectedPriceId || previewing}
                  data-testid="billing-change-review"
                >
                  {previewing ? t('change.calculating') : t('change.review')}
                </Button>
              </div>

              {activePreview && (
                <div
                  className="space-y-3 rounded-md bg-muted/40 p-3"
                  data-testid="billing-change-preview"
                >
                  <p className="font-medium text-foreground">
                    {t('change.previewHeading', {
                      plan: tPlans(activePreview.target.plan),
                      cycle: activePreview.target.cycle,
                    })}
                  </p>
                  <p className="text-xs">
                    {activePreview.prorationBillingMode === 'prorated_immediately'
                      ? t('change.proratedNow')
                      : t('change.proratedNextInvoice')}
                  </p>
                  <dl className="grid gap-1 text-xs sm:grid-cols-2">
                    <dt>{t('change.dueNow')}</dt>
                    <dd className="font-medium text-foreground sm:text-right">
                      {formatMoney(activePreview.immediateCharge) ?? t('change.noImmediateCharge')}
                    </dd>
                    <dt>{t('change.nextInvoice')}</dt>
                    <dd className="font-medium text-foreground sm:text-right">
                      {formatMoney(activePreview.nextCharge) ?? t('change.atRenewal')}
                    </dd>
                    <dt>{t('change.regularRenewal')}</dt>
                    <dd className="font-medium text-foreground sm:text-right">
                      {formatMoney(activePreview.recurringCharge) ?? t('change.unavailable')}
                    </dd>
                  </dl>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      onClick={confirmChange}
                      disabled={applying}
                      data-testid="billing-change-confirm"
                    >
                      {applying ? t('change.applying') : t('change.confirm')}
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => setPreview(null)}>
                      {t('change.cancel')}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {currentSubscription?.trialEndsAt && currentSubscription.renews !== false && (
            <p className="text-xs" data-testid="cloud-plan-trial">
              {t('trial', { date: trialEndLabel(currentSubscription.trialEndsAt) })}
            </p>
          )}

          {currentSubscription?.trialEndsAt && currentSubscription.renews === false && (
            <p className="text-xs" data-testid="cloud-plan-trial-ending">
              {t('trialEnding', { date: trialEndLabel(currentSubscription.trialEndsAt) })}
            </p>
          )}

          {currentSubscription &&
            !currentSubscription.canChange &&
            !currentSubscription.trialEndsAt && <p className="text-xs">{t('changeUnavailable')}</p>}
        </div>
      )}
    </section>
  );
}
