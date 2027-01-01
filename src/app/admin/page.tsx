'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { confirmDialog } from '@/lib/confirm';
import PageHeader from '@/components/PageHeader';
import { getFormatter, useFormatter, useTranslations } from '@/i18n';
import { useLectorMode } from '@/lib/use-env';
import {
  getAdminSummary,
  getAdminUsers,
  getAuditLog,
  suspendUser,
  restoreUser,
  compUser,
  uncompUser,
  exportUser,
  resetMfa,
  sendPasswordReset,
  resendVerification,
  forceVerify,
  revokeSessions,
  resyncPaddle,
  startImpersonation,
  type AdminSummary,
  type AdminUserRow,
  type AdminAuditEntry,
} from '@/lib/admin-client';

// The plan that the comp prompt offers first. It is an input value, not interface text.
const DEFAULT_COMP_PLAN = 'plus';
// The glyph of the "More actions" button. Its accessible name is in the catalogue.
const MORE_ACTIONS_GLYPH = '⋯';

type AdminTranslator = ReturnType<typeof useTranslations<'admin'>>;

/** An action in the "More actions" menu that only sends a request and loads the data again. */
type MenuAction =
  | 'resyncPaddle'
  | 'resetMfa'
  | 'passwordReset'
  | 'resendVerification'
  | 'forceVerify'
  | 'revokeSessions';

function formatBytes(n: number, t: AdminTranslator): string {
  if (n < 1024) return t('units.bytes', { value: String(n) });
  if (n < 1024 * 1024) return t('units.kilobytes', { value: (n / 1024).toFixed(1) });
  return t('units.megabytes', { value: (n / (1024 * 1024)).toFixed(1) });
}

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return getFormatter().dateTime(d, { year: 'numeric', month: 'short', day: 'numeric' });
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return getFormatter().dateTime(d, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function planBadge(row: AdminUserRow, t: AdminTranslator): { label: string; className: string } {
  if (row.suspended)
    return { label: t('plan.suspended'), className: 'bg-destructive/15 text-destructive' };
  if (row.entitled)
    return {
      label: row.plan === 'plus' ? t('plan.plus') : t('plan.cloud'),
      className: 'bg-primary/15 text-primary',
    };
  // Comped without a paid subscription: that tier on the house.
  if (row.compedPlan)
    return {
      label: t('plan.comped', { plan: row.compedPlan }),
      className: 'bg-primary/15 text-primary',
    };
  if (row.plan === 'free') {
    return { label: t('plan.free'), className: 'bg-muted text-muted-foreground' };
  }
  return { label: row.status, className: 'bg-muted text-muted-foreground' };
}

function StatCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </div>
      <div className="mt-1 text-2xl font-extrabold text-foreground">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

export default function AdminPage() {
  const mode = useLectorMode();
  const t = useTranslations('admin');
  const format = useFormatter();
  const [state, setState] = useState<'loading' | 'ready' | 'forbidden' | 'error'>('loading');
  const [summary, setSummary] = useState<AdminSummary | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [audit, setAudit] = useState<AdminAuditEntry[]>([]);
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, u, a] = await Promise.all([getAdminSummary(), getAdminUsers(), getAuditLog()]);
      setSummary(s);
      // Most recent signups first; suspended float to the top for attention.
      setUsers(
        [...u].sort((a, b) => {
          if (a.suspended !== b.suspended) return a.suspended ? -1 : 1;
          return (b.createdAt ?? '').localeCompare(a.createdAt ?? '');
        }),
      );
      setAudit(a);
      setState('ready');
    } catch (err) {
      // The gated endpoints 403 for a non-admin; apiFetch surfaces that as a
      // non-ok response the data layer turns into a throw.
      const msg = err instanceof Error ? err.message : '';
      setState(/40[34]/.test(msg) ? 'forbidden' : 'error');
    }
  }, []);

  useEffect(() => {
    if (mode === 'cloud') load();
    else if (mode !== 'unknown') setState('forbidden');
  }, [mode, load]);

  const onSuspend = useCallback(
    async (row: AdminUserRow) => {
      const reason = window.prompt(t('actions.suspendPrompt', { email: row.email }), '');
      if (reason === null) return; // cancelled
      setBusyId(row.id);
      try {
        await suspendUser(row.id, reason);
        toast.success(t('actions.suspended', { email: row.email }));
        await load();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t('actions.suspendFailed'));
      } finally {
        setBusyId(null);
      }
    },
    [load, t],
  );

  const onRestore = useCallback(
    async (row: AdminUserRow) => {
      setBusyId(row.id);
      try {
        await restoreUser(row.id);
        toast.success(t('actions.restored', { email: row.email }));
        await load();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t('actions.restoreFailed'));
      } finally {
        setBusyId(null);
      }
    },
    [load, t],
  );

  const onExport = useCallback(
    async (row: AdminUserRow) => {
      setBusyId(row.id);
      try {
        await exportUser(row.id, row.email);
        toast.success(t('actions.exported', { email: row.email }));
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t('actions.exportFailed'));
      } finally {
        setBusyId(null);
      }
    },
    [t],
  );

  const onToggleComp = useCallback(
    async (row: AdminUserRow) => {
      if (row.compedPlan) {
        setBusyId(row.id);
        try {
          await uncompUser(row.id);
          toast.success(t('actions.compRevoked', { email: row.email }));
          await load();
        } catch (err) {
          toast.error(err instanceof Error ? err.message : t('actions.compFailed'));
        } finally {
          setBusyId(null);
        }
        return;
      }
      // Not comped → pick a tier. cloud (base) or plus (premium allowances).
      const answer = window
        .prompt(t('actions.compPrompt', { email: row.email }), DEFAULT_COMP_PLAN)
        ?.trim()
        .toLowerCase();
      if (!answer) return;
      if (answer !== 'cloud' && answer !== 'plus') {
        toast.error(t('actions.compInvalid'));
        return;
      }
      setBusyId(row.id);
      try {
        await compUser(row.id, answer, 'tester');
        toast.success(t('actions.comped', { email: row.email, plan: answer }));
        await load();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t('actions.compFailed'));
      } finally {
        setBusyId(null);
      }
    },
    [load, t],
  );

  // Begin a read-only "view as" session (#320), then hard-navigate to the app
  // home. The full reload is deliberate: the client's tenant-keyed caches
  // (data-layer, language-cache) assume account switches are hard navigations,
  // so a soft push would leave the operator's cached data over the target's.
  const onImpersonate = useCallback(
    async (row: AdminUserRow) => {
      setMenuId(null);
      const accepted = await confirmDialog({
        message: t('actions.impersonateConfirm', { email: row.email }),
        confirmLabel: t('menu.impersonate'),
        destructive: false,
      });
      if (!accepted) return;
      setBusyId(row.id);
      try {
        await startImpersonation(row.id);
        window.location.assign('/');
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t('actions.impersonateFailed'));
        setBusyId(null);
      }
    },
    [t],
  );

  // Auth/support actions that just POST and reload. `confirmMsg` gates the
  // destructive ones behind a confirmation; the menu closes either way.
  // `action` names the pair of toast messages in `admin.actions`.
  const runAction = useCallback(
    async (
      row: AdminUserRow,
      fn: (id: string) => Promise<void>,
      action: MenuAction,
      confirmMsg?: string,
    ) => {
      setMenuId(null);
      if (
        confirmMsg &&
        !(await confirmDialog({ message: confirmMsg, confirmLabel: t(`menu.${action}`) }))
      ) {
        return;
      }
      setBusyId(row.id);
      try {
        await fn(row.id);
        toast.success(t(`actions.${action}.done`, { email: row.email }));
        await load();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t(`actions.${action}.failed`));
      } finally {
        setBusyId(null);
      }
    },
    [load, t],
  );

  const filtered = users.filter((u) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      u.email.toLowerCase().includes(q) ||
      (u.name ?? '').toLowerCase().includes(q) ||
      (u.plan ?? '').includes(q) ||
      u.status.includes(q) ||
      (u.compedPlan ?? '').includes(q) ||
      (u.languages ?? []).some(
        (lang) => lang.code.toLowerCase() === q || lang.name.toLowerCase().includes(q),
      )
    );
  });

  if (state === 'loading') {
    return (
      <main className="mx-auto max-w-7xl px-6 py-8">
        <PageHeader title={t('page.title')} />
        <p className="text-sm text-muted-foreground">{t('page.loading')}</p>
      </main>
    );
  }

  if (state === 'forbidden') {
    return (
      <main className="mx-auto max-w-7xl px-6 py-8">
        <PageHeader title={t('page.title')} />
        <p className="mb-4 text-muted-foreground">{t('page.forbidden')}</p>
        <Link href="/" className="text-primary hover:underline">
          {t('page.returnHome')}
        </Link>
      </main>
    );
  }

  if (state === 'error') {
    return (
      <main className="mx-auto max-w-7xl px-6 py-8">
        <PageHeader title={t('page.title')} />
        <p className="mb-4 text-destructive">{t('page.loadFailed')}</p>
        <button onClick={load} className="text-primary hover:underline">
          {t('page.retry')}
        </button>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-7xl px-6 py-8">
      <PageHeader title={t('page.title')}>
        <span className="text-sm text-muted-foreground">
          {summary
            ? t('page.period', { period: summary.period, dayPeriod: summary.dayPeriod })
            : ''}
        </span>
      </PageHeader>

      {summary && (
        <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
          <StatCard
            label={t('stats.accounts')}
            value={summary.users}
            hint={t('stats.accountsHint', {
              verified: summary.verified,
              suspended: summary.suspended,
            })}
          />
          <StatCard
            label={t('stats.subscribers')}
            value={summary.subscribers}
            hint={Object.entries(summary.byPlan)
              .map(([plan, count]) => t('stats.planCount', { count, plan }))
              .join(' · ')}
          />
          <StatCard label={t('stats.freeAccounts')} value={summary.freeAccounts} />
          <StatCard
            label={t('stats.managedGlosses')}
            value={
              summary.usageTracked ? format.number(summary.usageTotals.wordGlossesPerMonth) : '—'
            }
            hint={
              summary.usageTracked
                ? t('stats.fromFree', { count: summary.freeUsageTotals.wordGlossesPerMonth })
                : t('stats.meteringMissing')
            }
          />
          <StatCard
            label={t('stats.phraseContext')}
            value={
              summary.usageTracked
                ? `${format.number(summary.usageTotals.phraseTranslationsPerDay)} / ${format.number(summary.usageTotals.contextTranslationsPerDay)}`
                : '—'
            }
            hint={
              summary.usageTracked
                ? t('stats.phraseContextFromFree', {
                    phrases: summary.freeUsageTotals.phraseTranslationsPerDay,
                    contexts: summary.freeUsageTotals.contextTranslationsPerDay,
                    dayPeriod: summary.dayPeriod,
                  })
                : summary.dayPeriod
            }
          />
          <StatCard
            label={t('stats.richAi')}
            value={summary.usageTracked ? format.number(summary.usageTotals.llmRequests) : '—'}
          />
          <StatCard
            label={t('stats.ttsChars')}
            value={summary.usageTracked ? format.number(summary.usageTotals.ttsChars) : '—'}
          />
        </div>
      )}

      {summary && summary.activeLast7Days !== undefined && summary.withLibrary !== undefined && (
        <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <StatCard
            label={t('stats.active7Days')}
            value={summary.activeLast7Days}
            hint={t('stats.active30Days', { count: summary.activeLast30Days ?? 0 })}
          />
          <StatCard
            label={t('stats.withLibrary')}
            value={summary.withLibrary}
            hint={t('stats.withoutLessons', { count: summary.users - summary.withLibrary })}
          />
          <StatCard
            label={t('stats.onboardingDone')}
            value={summary.onboarding?.completed ?? 0}
            hint={t('stats.onboardingHint', {
              inProgress: summary.onboarding?.inProgress ?? 0,
              skipped: summary.onboarding?.skipped ?? 0,
            })}
          />
        </div>
      )}

      {summary && (summary.languages ?? []).length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 text-sm font-semibold tracking-wide text-muted-foreground uppercase">
            {t('languages.heading')}
          </h2>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-border bg-card text-left text-xs tracking-wide text-muted-foreground uppercase">
                  <th className="px-4 py-3 font-medium">{t('languages.language')}</th>
                  <th className="px-4 py-3 font-medium">{t('languages.target')}</th>
                  <th className="px-4 py-3 font-medium">{t('languages.optedIn')}</th>
                  <th className="px-4 py-3 font-medium">{t('languages.withContent')}</th>
                  <th className="px-4 py-3 font-medium">{t('languages.lessons')}</th>
                  <th className="px-4 py-3 font-medium">{t('languages.vocab')}</th>
                  <th className="px-4 py-3 font-medium">{t('languages.known')}</th>
                  <th className="px-4 py-3 font-medium">{t('languages.wordsRead')}</th>
                </tr>
              </thead>
              <tbody>
                {(summary.languages ?? []).map((lang) => (
                  <tr key={lang.code} className="border-b border-border last:border-0">
                    <td className="px-4 py-3">
                      <span className="mr-1.5" aria-hidden>
                        {lang.flag}
                      </span>
                      <span className="font-medium text-foreground">{lang.name}</span>
                      <span className="ml-1.5 text-xs text-muted-foreground">{lang.code}</span>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{lang.targetUsers}</td>
                    <td className="px-4 py-3 text-muted-foreground">{lang.optedIn}</td>
                    <td className="px-4 py-3 text-muted-foreground">{lang.contentUsers}</td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {format.number(lang.lessons)}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{format.number(lang.vocab)}</td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {format.number(lang.knownWords)}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {format.number(lang.wordsRead)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <div className="mb-3 flex items-center justify-between gap-3">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('users.searchPlaceholder')}
          className="w-72 max-w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:border-ring focus:ring-1 focus:ring-ring"
        />
        <span className="text-xs text-muted-foreground">
          {t('users.shown', { shown: filtered.length, total: users.length })}
        </span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full min-w-[980px] text-sm">
          <thead>
            <tr className="border-b border-border bg-card text-left text-xs tracking-wide text-muted-foreground uppercase">
              <th className="px-4 py-3 font-medium">{t('users.account')}</th>
              <th className="px-4 py-3 font-medium">{t('users.plan')}</th>
              <th className="px-4 py-3 font-medium">{t('users.languages')}</th>
              <th className="px-4 py-3 font-medium">{t('users.signedUp')}</th>
              <th className="px-4 py-3 font-medium">{t('users.lastActive')}</th>
              <th className="px-4 py-3 font-medium">{t('users.library')}</th>
              <th className="px-4 py-3 font-medium">{t('users.managedUsage')}</th>
              <th className="px-4 py-3 font-medium">{t('users.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((u) => {
              const badge = planBadge(u, t);
              const busy = busyId === u.id;
              return (
                <tr key={u.id} className="border-b border-border last:border-0">
                  <td className="px-4 py-3">
                    <div className="font-medium text-foreground">{u.email}</div>
                    <div className="text-xs text-muted-foreground">
                      {u.emailVerified ? u.name || u.id : t('users.unverified')}
                    </div>
                    {u.suspended && u.suspendedReason && (
                      <div className="text-xs text-destructive">{u.suspendedReason}</div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {(u.languages ?? []).length === 0 ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <div className="flex flex-col gap-0.5">
                        {(u.languages ?? []).map((lang) => (
                          <div
                            key={lang.code}
                            className="flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <span aria-hidden>{lang.flag}</span>
                            <span
                              className={
                                lang.target
                                  ? 'font-medium text-foreground'
                                  : 'text-muted-foreground'
                              }
                            >
                              {lang.name}
                            </span>
                            {lang.target && (
                              <span className="rounded bg-muted px-1 text-[10px] tracking-wide text-muted-foreground uppercase">
                                {t('users.targetBadge')}
                              </span>
                            )}
                            {(lang.lessons > 0 || lang.vocab > 0) && (
                              <span className="text-xs text-muted-foreground">
                                {t('users.languageCounts', {
                                  lessons: lang.lessons,
                                  vocab: lang.vocab,
                                })}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                    {formatDate(u.createdAt)}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                    {formatDate(u.lastActiveAt)}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                    {t('users.libraryCounts', {
                      lessons: u.library.lessons,
                      vocab: u.library.vocab,
                    })}
                    <div className="text-xs">{formatBytes(u.library.storageBytes, t)}</div>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                    {u.usage.tracked ? (
                      <>
                        <div>
                          {t('users.usageTranslations', {
                            glosses: u.usage.wordGlossesPerMonth,
                            phrases: u.usage.phraseTranslationsPerDay,
                            contexts: u.usage.contextTranslationsPerDay,
                          })}
                        </div>
                        <div className="text-xs">
                          {t('users.usageAi', {
                            requests: u.usage.llmRequests,
                            chars: u.usage.ttsChars,
                          })}
                        </div>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="flex gap-2">
                      <button
                        onClick={() => onExport(u)}
                        disabled={busy}
                        className="rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-50"
                      >
                        {t('users.export')}
                      </button>
                      <button
                        onClick={() => onToggleComp(u)}
                        disabled={busy}
                        className={`rounded-md border px-2 py-1 text-xs font-medium disabled:opacity-50 ${
                          u.compedPlan
                            ? 'border-border text-muted-foreground hover:bg-accent'
                            : 'border-primary/40 text-primary hover:bg-primary/10'
                        }`}
                        title={t('users.compTitle')}
                      >
                        {u.compedPlan ? t('users.uncomp') : t('users.comp')}
                      </button>
                      {u.suspended ? (
                        <button
                          onClick={() => onRestore(u)}
                          disabled={busy}
                          className="rounded-md border border-primary/40 px-2 py-1 text-xs font-medium text-primary hover:bg-primary/10 disabled:opacity-50"
                        >
                          {t('users.restore')}
                        </button>
                      ) : (
                        <button
                          onClick={() => onSuspend(u)}
                          disabled={busy}
                          className="rounded-md border border-destructive/40 px-2 py-1 text-xs font-medium text-destructive hover:bg-destructive/10 disabled:opacity-50"
                        >
                          {t('users.suspend')}
                        </button>
                      )}
                      <div className="relative">
                        <button
                          onClick={() => setMenuId(menuId === u.id ? null : u.id)}
                          disabled={busy}
                          aria-label={t('users.moreActions')}
                          className="rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-50"
                        >
                          {MORE_ACTIONS_GLYPH}
                        </button>
                        {menuId === u.id && (
                          <div className="absolute right-0 z-10 mt-1 w-52 overflow-hidden rounded-lg border border-border bg-card shadow-lg">
                            <MenuItem onClick={() => onImpersonate(u)}>
                              {t('menu.impersonate')}
                            </MenuItem>
                            {summary?.billingResyncAvailable && (
                              <MenuItem onClick={() => runAction(u, resyncPaddle, 'resyncPaddle')}>
                                {t('menu.resyncPaddle')}
                              </MenuItem>
                            )}
                            <MenuItem
                              onClick={() =>
                                runAction(
                                  u,
                                  resetMfa,
                                  'resetMfa',
                                  t('actions.resetMfaConfirm', { email: u.email }),
                                )
                              }
                            >
                              {t('menu.resetMfa')}
                            </MenuItem>
                            <MenuItem
                              onClick={() => runAction(u, sendPasswordReset, 'passwordReset')}
                            >
                              {t('menu.passwordReset')}
                            </MenuItem>
                            {!u.emailVerified && (
                              <>
                                <MenuItem
                                  onClick={() =>
                                    runAction(u, resendVerification, 'resendVerification')
                                  }
                                >
                                  {t('menu.resendVerification')}
                                </MenuItem>
                                <MenuItem onClick={() => runAction(u, forceVerify, 'forceVerify')}>
                                  {t('menu.forceVerify')}
                                </MenuItem>
                              </>
                            )}
                            <MenuItem
                              destructive
                              onClick={() =>
                                runAction(
                                  u,
                                  revokeSessions,
                                  'revokeSessions',
                                  t('actions.revokeSessionsConfirm', { email: u.email }),
                                )
                              }
                            >
                              {t('menu.revokeSessions')}
                            </MenuItem>
                          </div>
                        )}
                      </div>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <section className="mt-8">
        <h2 className="mb-3 text-sm font-semibold tracking-wide text-muted-foreground uppercase">
          {t('audit.heading')}
        </h2>
        {audit.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('audit.empty')}</p>
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {audit.map((e) => (
              <li key={e.id} className="flex flex-wrap items-baseline gap-x-2 px-4 py-2 text-sm">
                <span className="text-muted-foreground">{formatDateTime(e.createdAt)}</span>
                <span className="font-medium text-foreground">
                  {e.actorEmail ?? t('audit.operator')}
                </span>
                <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                  {e.action}
                </span>
                {e.targetEmail && <span className="text-muted-foreground">→ {e.targetEmail}</span>}
                {e.detail && <span className="text-xs text-muted-foreground">({e.detail})</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

function MenuItem({
  children,
  onClick,
  destructive,
}: {
  children: ReactNode;
  onClick: () => void;
  destructive?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={`block w-full px-3 py-2 text-left text-xs font-medium hover:bg-accent ${
        destructive ? 'text-destructive' : 'text-foreground'
      }`}
    >
      {children}
    </button>
  );
}
