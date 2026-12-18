'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button, buttonVariants } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useTranslations } from '@/i18n';
import { apiUrl, checkoutUrl } from '@/lib/api-base';
import { authClient } from '@/lib/auth-client';
import { activeTenantId } from '@/lib/language-cache';
import { clearDeviceDataForSignOut, confirmSignOut } from '@/lib/offline/sign-out';
import { paidPlanFromSearch, promoFromSearch, type PaidPlan } from '@/lib/auth-return';
import {
  fetchBillingStatus,
  startCheckout,
  type BillingPrice,
  type BillingStatus,
} from '@/lib/billing';

/**
 * The Free upgrade / paid-only recovery screen (#224): pick a plan → the API creates a Paddle
 * transaction → redirect to lector.dev/checkout, where the overlay opens on
 * Paddle's approved domain (app.lector.dev is not approved) → Paddle bounces
 * back here with ?checkout=success → poll /api/billing/status until the webhook
 * marks the subscription active → into the app. Also the #216 lapse contract's
 * other half: a Free or locked account can always export its data or sign out here.
 *
 * Lives in the (auth) route group for the chrome-free shell and the selfhost
 * bounce, but unlike its siblings it REQUIRES a session (AuthGuard treats it
 * as a normal route) — checkout needs to know who it's activating.
 */

/**
 * Plan copy mirrored from lector-site's /pricing tiers (its `tiers` array) —
 * static on purpose: what the tier costs must render even when Paddle is
 * unreachable, and the two surfaces should read identically. If the site
 * copy changes, change this with it. The Paddle `pri_…` ids stay env-config
 * (PADDLE_PRICE_*, api/src/lib/billing.ts) — a tier renders its buy buttons
 * only for the cycles that have one configured.
 */
const TIERS = [
  {
    plan: 'cloud',
    monthlyPrice: '$5',
    annualPrice: '$50',
    badgeKey: 'tiers.cloud.badge',
    featureKeys: [
      'tiers.cloud.features.managed',
      'tiers.cloud.features.allowance',
      'tiers.cloud.features.voices',
      'tiers.cloud.features.room',
      'tiers.cloud.features.backups',
      'tiers.cloud.features.support',
    ],
    featured: true,
  },
  {
    plan: 'plus',
    monthlyPrice: '$12',
    annualPrice: '$120',
    badgeKey: null,
    featureKeys: [
      'tiers.plus.features.everything',
      'tiers.plus.features.allowance',
      'tiers.plus.features.support',
      'tiers.plus.features.earlyAccess',
    ],
    featured: false,
  },
] as const;

/** Each feature list holds message keys of `billing.subscribe`, not text. */
const FREE_FEATURE_KEYS = [
  'read',
  'vocabulary',
  'library',
  'dictionary',
  'glosses',
  'phrases',
  'context',
  'voices',
  'ownKey',
  'export',
] as const;

const SELF_HOST_FEATURE_KEYS = ['everything', 'data', 'keys'] as const;

const CYCLES = ['month', 'year'] as const;

// A decoration that screen readers do not read. It is not interface text.
const CHECK_MARK = '✓';

const INSTALL_GUIDE_URL = 'https://lector.dev/docs/installation/';

type Cycle = BillingPrice['cycle'];

type Phase = 'loading' | 'pick' | 'activating' | 'slow' | 'unavailable' | 'suspended';

export default function SubscribePage() {
  const t = useTranslations('billing.subscribe');
  const tPlans = useTranslations('billing.plans');
  const amount = (chunks: ReactNode) => (
    <span className="text-2xl font-bold text-foreground">{chunks}</span>
  );
  const rest = (chunks: ReactNode) => (
    <span className="text-sm text-muted-foreground">{chunks}</span>
  );
  const strong = (chunks: ReactNode) => <span className="font-semibold">{chunks}</span>;
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [opening, setOpening] = useState<string | null>(null);
  const [requestedPlan, setRequestedPlan] = useState<PaidPlan | null>(null);
  // A campaign code word from the marketing link (#516). Only the API knows
  // whether it maps to a discount, so this is what we offer Paddle, not a
  // promise about the price.
  const [promo, setPromo] = useState<string | null>(null);
  const [rejectedPromo, setRejectedPromo] = useState<string | null>(null);
  const [trialWithdrawn, setTrialWithdrawn] = useState(false);
  // The billing cycle the reader selected. Null means the default cycle.
  const [chosenCycle, setChosenCycle] = useState<Cycle | null>(null);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // One-shot activation poll: the webhook usually lands within seconds of
  // checkout completing; give it 90 before suggesting patience.
  const pollUntilActive = useCallback(() => {
    function tick(attempt: number) {
      pollTimer.current = setTimeout(async () => {
        const s = await fetchBillingStatus();
        if (s?.subscriptionActive) {
          // Hard navigation on purpose — every guard and cache re-evaluates.
          window.location.replace('/');
          return;
        }
        if (attempt >= 45) {
          setPhase('slow');
          return;
        }
        tick(attempt + 1);
      }, 2000);
    }
    tick(0);
  }, []);

  useEffect(() => () => clearTimeout(pollTimer.current ?? undefined), []);

  useEffect(() => {
    let cancelled = false;
    const requested = paidPlanFromSearch(window.location.search);
    const requestedPromo = promoFromSearch(window.location.search);

    fetchBillingStatus().then((s) => {
      if (cancelled) return;

      setRequestedPlan(requested);
      setPromo(requestedPromo);

      // Billing off, already paid/exempt, or status unreachable → this page
      // has no business rendering; the rest of the app knows better than us.
      // Free access alone is not a reason to redirect: /subscribe doubles as
      // its opt-in upgrade surface.
      if (s === null || !s.enforced) {
        window.location.replace('/');
        return;
      }

      setStatus(s);

      // Suspension is an abuse/security lock, not a billing state. It wins
      // over Free and paid activation so the page cannot offer a misleading
      // "Continue" loop while the API is correctly denying app access.
      if (s.suspended) {
        setPhase('suspended');
        return;
      }

      if (s.subscriptionActive || s.exempt) {
        window.location.replace('/');
        return;
      }

      // Returning from the lector.dev overlay (Paddle's successUrl bounces
      // here): the webhook may not have landed yet, so show activation and
      // poll rather than the tiles the user just used.
      if (new URLSearchParams(window.location.search).get('checkout') === 'success') {
        setPhase('activating');
        pollUntilActive();
        return;
      }

      // Nothing to sell, or nowhere approved to check out → graceful fallback
      // (dev and the e2e billing server run without prices / CHECKOUT_URL).
      if (s.checkout.prices.length === 0 || checkoutUrl() === '') {
        setPhase('unavailable');
        return;
      }

      setPhase('pick');
    });

    return () => {
      cancelled = true;
    };
  }, [pollUntilActive]);

  async function openCheckout(price: BillingPrice) {
    if (opening !== null) return;
    setOpening(price.id);
    // Keep the cycle of the click. A fresh status can change the default cycle.
    setChosenCycle(price.cycle);
    setRejectedPromo(null);
    setTrialWithdrawn(false);
    const started = await startCheckout(price.id, promo);
    if (started === null) {
      setOpening(null);
      toast.error(t('checkoutFailed'));
      return;
    }
    // The screen offered the $1 first month, but the API did not apply it. Stop
    // before the overlay shows a different total, and load the true offer.
    if (price.cycle === 'month' && trialPlans.includes(price.plan) && !started.trial) {
      const fresh = await fetchBillingStatus();
      if (fresh) setStatus(fresh);
      setOpening(null);
      setTrialWithdrawn(true);
      return;
    }
    // A code the API could not map must stop here. Redirecting anyway would
    // send the reader to an overlay showing a different number than the one
    // they expected, which is the one outcome this feature must not produce.
    // The plan stays available: the next click sends no code and proceeds at
    // full price.
    if (started.discount === 'unknown') {
      setOpening(null);
      setRejectedPromo(promo);
      setPromo(null);
      return;
    }
    // Hard navigate to the approved-domain checkout page; Paddle opens the
    // overlay for this transaction there and bounces back to ?checkout=success.
    // Pass the current theme so the overlay matches the app; the tenant rides
    // the transaction (custom_data), never the URL.
    const theme = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
    window.location.assign(
      `${checkoutUrl()}?_ptxn=${encodeURIComponent(started.txnId)}&theme=${theme}`,
    );
  }

  async function signOut() {
    const tenant = activeTenantId();
    if (!(await confirmSignOut(tenant))) return;
    try {
      await authClient.signOut();
    } finally {
      await clearDeviceDataForSignOut(tenant);
    }
    window.location.replace('/login');
  }

  const lapsed = status !== null && status.status !== 'none';
  const showFree = status?.freeTierEnabled === true && !status.suspended;
  // A lapsed or suspended account came here because access changed. The export
  // is then the first thing it may want, so it gets a card above the plans.
  const exportProminent = status !== null && (lapsed || status.suspended);
  const trialPlans = status?.checkout.trialPlans ?? [];
  const trialOffered = phase === 'pick' && trialPlans.length > 0;
  const prices = status?.checkout.prices ?? [];
  const hasMonthly = prices.some((p) => p.cycle === 'month');
  const hasAnnual = prices.some((p) => p.cycle === 'year');
  // The $1 first month exists only on a monthly price, so monthly is the default
  // while the account can get it. If not, annual is the default: ten months of
  // price for twelve months.
  const defaultCycle: Cycle = trialPlans.length > 0 || !hasAnnual ? 'month' : 'year';
  const cycle: Cycle = chosenCycle ?? defaultCycle;

  const copy = status?.suspended
    ? 'suspended'
    : lapsed
      ? showFree
        ? 'lapsedFree'
        : 'lapsed'
      : showFree
        ? 'free'
        : trialOffered
          ? 'trial'
          : 'paid';

  return (
    <div className="space-y-4" data-testid="subscribe-panel">
      <div>
        <h2 className="text-lg font-semibold text-foreground">{t(`heading.${copy}`)}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t(`intro.${copy}`)}</p>
      </div>

      {exportProminent && (
        <div
          className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
          data-testid="subscribe-export-card"
        >
          <div>
            <p className="font-semibold text-foreground">{t('exportCard.title')}</p>
            <p className="mt-1 text-xs text-muted-foreground">{t('exportCard.body')}</p>
          </div>
          <a
            href={apiUrl('/api/data')}
            className={buttonVariants({ variant: 'outline', className: 'shrink-0' })}
            data-testid="subscribe-export"
          >
            {t('export')}
          </a>
        </div>
      )}

      {phase === 'loading' && (
        <div className="flex justify-center py-8">
          <Spinner size="lg" label={t('loading')} className="text-primary" />
        </div>
      )}

      {phase === 'unavailable' && (
        <p className="rounded-lg border border-border bg-[var(--primary-soft)] p-3 text-sm text-foreground">
          {t('unavailable')}
        </p>
      )}

      {phase === 'suspended' && (
        <p className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-foreground">
          {t('suspended')}
        </p>
      )}

      {phase === 'pick' && promo !== null && (
        <p
          className="rounded-lg border border-primary/40 bg-[var(--primary-soft)] p-3 text-sm text-foreground"
          data-testid="subscribe-promo"
          data-promo={promo}
        >
          {t.rich('promoReady', { promo, strong })}
        </p>
      )}

      {phase === 'pick' && rejectedPromo !== null && (
        <p
          className="rounded-lg border border-border bg-muted p-3 text-sm text-foreground"
          data-testid="subscribe-promo-unknown"
        >
          {t.rich('promoUnknown', { promo: rejectedPromo, strong })}
        </p>
      )}

      {phase === 'pick' && trialWithdrawn && (
        <p
          className="rounded-lg border border-border bg-muted p-3 text-sm text-foreground"
          data-testid="subscribe-trial-unavailable"
        >
          {t('trialUnavailable')}
        </p>
      )}

      {(phase === 'activating' || phase === 'slow') && (
        <div
          className="rounded-lg border border-border bg-[var(--primary-soft)] p-3 text-sm text-foreground"
          data-testid="subscribe-activating"
        >
          {phase === 'activating' ? <p>{t('activating')}</p> : <p>{t('activationSlow')}</p>}
        </div>
      )}

      {showFree && phase !== 'loading' && phase !== 'activating' && phase !== 'slow' && (
        <div
          className="rounded-xl border border-border bg-card p-4"
          data-testid="subscribe-tier-free"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-foreground">{tPlans('free')}</span>
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
              {t('free.currentPlan')}
            </span>
          </div>
          <p className="mt-1">{t.rich('price.free', { amount, rest })}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t('free.tagline')}</p>
          <ul className="mt-3 space-y-1 text-xs text-muted-foreground">
            {FREE_FEATURE_KEYS.map((feature) => (
              <li key={feature} className="flex gap-2">
                <span aria-hidden="true" className="text-primary">
                  {CHECK_MARK}
                </span>
                {t(`free.features.${feature}`)}
              </li>
            ))}
          </ul>
          <Button
            type="button"
            variant="outline"
            className="mt-4 w-full cursor-pointer"
            onClick={() => window.location.replace('/')}
            data-testid="subscribe-continue-free"
          >
            {t('free.continue')}
          </Button>
        </div>
      )}

      {phase === 'pick' && hasMonthly && hasAnnual && (
        <div className="flex flex-col items-center gap-2">
          <div
            role="radiogroup"
            aria-label={t('cycle.label')}
            className="inline-flex rounded-full border border-border bg-muted p-1 text-sm"
            data-testid="subscribe-cycle"
          >
            {CYCLES.map((value) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={cycle === value}
                className={`cursor-pointer rounded-full px-4 py-1.5 font-medium transition-colors ${
                  cycle === value
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
                disabled={opening !== null}
                onClick={() => setChosenCycle(value)}
                data-testid={`subscribe-cycle-${value}`}
              >
                {t(`cycle.${value}`)}
              </button>
            ))}
          </div>
          {cycle === 'year' && trialPlans.length > 0 && (
            <p className="text-xs text-muted-foreground" data-testid="subscribe-cycle-note">
              {t('cycle.trialNote')}
            </p>
          )}
        </div>
      )}

      {phase === 'pick' && status !== null && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {TIERS.map((tier) => {
            const monthly = prices.find((p) => p.plan === tier.plan && p.cycle === 'month');
            const annual = prices.find((p) => p.plan === tier.plan && p.cycle === 'year');
            // A tier with one configured cycle shows that cycle for each selection.
            const price = cycle === 'year' ? (annual ?? monthly) : (monthly ?? annual);
            if (!price) return null;
            const requested = tier.plan === requestedPlan;
            const trial = price.cycle === 'month' && trialPlans.includes(tier.plan);
            const buttonCopy = trial
              ? t('action.trial', { price: tier.monthlyPrice })
              : price.cycle === 'year'
                ? t('action.annual', { price: tier.annualPrice })
                : t('action.monthly', { price: tier.monthlyPrice });
            return (
              <div
                key={tier.plan}
                className={`flex flex-col rounded-xl border p-4 ${
                  tier.featured || requested ? 'border-primary' : 'border-border'
                }`}
                data-testid={`subscribe-tier-${tier.plan}`}
                data-requested={requested || undefined}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">{tPlans(tier.plan)}</span>
                  <span className="flex items-center gap-1.5">
                    {requested && (
                      <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">
                        {t('selected')}
                      </span>
                    )}
                    {tier.badgeKey && (
                      <span className="rounded-full bg-[var(--primary-soft)] px-2 py-0.5 text-xs font-medium text-primary">
                        {t(tier.badgeKey)}
                      </span>
                    )}
                  </span>
                </div>
                {trial ? (
                  <p className="mt-1" data-testid={`subscribe-trial-${tier.plan}`}>
                    {t.rich('price.trial', {
                      price: tier.monthlyPrice,
                      amount,
                      rest,
                      nowrap: (chunks) => <span className="whitespace-nowrap">{chunks}</span>,
                    })}
                  </p>
                ) : price.cycle === 'year' ? (
                  <p className="mt-1">
                    {t.rich('price.annual', { price: tier.annualPrice, amount, rest })}
                  </p>
                ) : (
                  <p className="mt-1">
                    {t.rich('price.monthly', { price: tier.monthlyPrice, amount, rest })}
                  </p>
                )}
                <p className="mt-1 text-xs text-muted-foreground">
                  {t(`tiers.${tier.plan}.tagline`)}
                </p>
                <ul className="mt-3 mb-4 space-y-1 text-xs text-muted-foreground">
                  {tier.featureKeys.map((feature) => (
                    <li key={feature} className="flex gap-2">
                      <span aria-hidden="true" className="text-primary">
                        {CHECK_MARK}
                      </span>
                      {t(feature)}
                    </li>
                  ))}
                </ul>
                <Button
                  type="button"
                  className="mt-auto h-auto w-full cursor-pointer py-2 whitespace-normal"
                  disabled={opening !== null}
                  onClick={() => openCheckout(price)}
                  data-testid={`subscribe-price-${price.plan}-${price.cycle}`}
                >
                  {opening === price.id ? (
                    <>
                      <Spinner
                        tone="current"
                        label={t('action.opening')}
                        data-testid="subscribe-price-opening"
                      />
                      {t('action.openingProgress')}
                    </>
                  ) : (
                    buttonCopy
                  )}
                </Button>
              </div>
            );
          })}

          <div
            className="flex flex-col rounded-xl border border-border p-4"
            data-testid="subscribe-tier-selfhost"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-foreground">{t('selfHost.name')}</span>
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                {t('selfHost.badge')}
              </span>
            </div>
            <p className="mt-1">{t.rich('price.free', { amount, rest })}</p>
            <p className="mt-1 text-xs text-muted-foreground">{t('selfHost.tagline')}</p>
            <ul className="mt-3 mb-4 space-y-1 text-xs text-muted-foreground">
              {SELF_HOST_FEATURE_KEYS.map((feature) => (
                <li key={feature} className="flex gap-2">
                  <span aria-hidden="true" className="text-primary">
                    {CHECK_MARK}
                  </span>
                  {t(`selfHost.features.${feature}`)}
                </li>
              ))}
            </ul>
            <a
              href={INSTALL_GUIDE_URL}
              target="_blank"
              rel="noopener"
              className={buttonVariants({ variant: 'outline', className: 'mt-auto w-full' })}
              data-testid="subscribe-selfhost-docs"
            >
              {t('selfHost.installGuide')}
            </a>
          </div>
        </div>
      )}

      <div
        className={`flex items-center border-t border-border pt-4 text-sm ${
          exportProminent ? 'justify-end' : 'justify-between'
        }`}
      >
        {!exportProminent && (
          <a
            href={apiUrl('/api/data')}
            className="text-primary hover:underline"
            data-testid="subscribe-export"
          >
            {t('export')}
          </a>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={signOut}
          data-testid="subscribe-signout"
        >
          {t('signOut')}
        </Button>
      </div>
    </div>
  );
}
