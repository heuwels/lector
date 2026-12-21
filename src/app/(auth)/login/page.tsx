'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import TurnstileWidget, { turnstileSiteKey } from '@/components/TurnstileWidget';
import { useTranslations } from '@/i18n';
import { authClient } from '@/lib/auth-client';
import { authHref, sanitizeAuthReturnPath } from '@/lib/auth-return';
import { rememberedSessionUser } from '@/lib/offline/session';
import { clearDeviceDataForSignOut } from '@/lib/offline/sign-out';
import { useGithubLogin, useOidcLogin, useOidcProviderName } from '@/lib/use-env';

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}

function LoginForm() {
  const router = useRouter();
  const t = useTranslations('auth.login');
  const params = useSearchParams();
  const { data: session, isPending } = authClient.useSession();
  const githubEnabled = useGithubLogin();
  const oidcEnabled = useOidcLogin();
  const oidcName = useOidcProviderName();
  const returnPath = sanitizeAuthReturnPath(params.get('next'));
  const destination = returnPath ?? '/';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [captchaToken, setCaptchaToken] = useState('');
  // Turnstile tokens are single-use: bump the key after a failed submit so
  // the widget remounts and issues a fresh one.
  const [captchaRound, setCaptchaRound] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);

  const accountDeleted = params.get('deleted') === '1';
  useEffect(() => {
    if (accountDeleted) void clearDeviceDataForSignOut(rememberedSessionUser());
  }, [accountDeleted]);

  // Signed in already (or just now) → the requested plan, or into the app.
  useEffect(() => {
    if (!isPending && session) router.replace(destination);
  }, [destination, isPending, session, router]);

  function captchaHeaders(): Record<string, string> {
    return captchaToken ? { 'x-captcha-response': captchaToken } : {};
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setUnverifiedEmail(null);

    const { data, error } = await authClient.signIn.email({
      email,
      password,
      fetchOptions: { headers: captchaHeaders() },
    });

    if (!error) {
      // A 2FA-enrolled account answers with a challenge instead of a session —
      // the TOTP code on /two-factor completes the sign-in.
      if (data && 'twoFactorRedirect' in data && data.twoFactorRedirect) {
        router.replace(authHref('/two-factor', returnPath));
      } else {
        router.replace(destination);
      }
      return;
    }

    setSubmitting(false);
    setCaptchaToken('');
    setCaptchaRound((r) => r + 1);
    if (error.code === 'EMAIL_NOT_VERIFIED') {
      setUnverifiedEmail(email);
      return;
    }
    toast.error(error.status === 401 ? t('invalidCredentials') : (error.message ?? t('failed')));
  }

  async function resendVerification() {
    if (!unverifiedEmail) return;
    const { error } = await authClient.sendVerificationEmail({
      email: unverifiedEmail,
      callbackURL: `${window.location.origin}${destination}`,
    });
    if (error) toast.error(error.message ?? t('resendFailed'));
    else toast.success(t('resendSent'));
  }

  async function handleGithub() {
    await authClient.signIn.social({
      provider: 'github',
      callbackURL: `${window.location.origin}${destination}`,
    });
  }

  async function handleOidc() {
    // BYO OIDC (#218) — providerId 'oidc' is fixed server-side (accounts.ts).
    await authClient.signIn.social({
      provider: 'oidc',
      callbackURL: `${window.location.origin}${destination}`,
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <h2 className="text-lg font-semibold text-foreground">{t('heading')}</h2>

      {params.get('deleted') === '1' && (
        <div
          className="rounded-lg border border-border bg-[var(--primary-soft)] p-3 text-sm text-foreground"
          data-testid="login-deleted-notice"
        >
          {t('accountDeleted')}
        </div>
      )}

      {unverifiedEmail && (
        <div
          className="rounded-lg border border-border bg-[var(--primary-soft)] p-3 text-sm text-foreground"
          data-testid="login-unverified-notice"
        >
          <p>
            {t.rich('unverified', {
              email: unverifiedEmail,
              highlight: (chunks) => <span className="font-medium">{chunks}</span>,
            })}
          </p>
          <button
            type="button"
            onClick={resendVerification}
            className="mt-1 font-medium text-primary hover:underline"
          >
            {t('resendVerification')}
          </button>
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="email">{t('email')}</Label>
        <Input
          id="email"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          data-testid="login-email"
        />
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label htmlFor="password">{t('password')}</Label>
          <Link
            href={authHref('/reset-password', returnPath)}
            className="text-xs text-primary hover:underline"
          >
            {t('forgotPassword')}
          </Link>
        </div>
        <Input
          id="password"
          type="password"
          required
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          data-testid="login-password"
        />
      </div>

      <TurnstileWidget key={captchaRound} onToken={setCaptchaToken} />

      <Button
        type="submit"
        className="w-full"
        disabled={submitting || (!!turnstileSiteKey() && !captchaToken)}
        data-testid="login-submit"
      >
        {submitting ? t('submitting') : t('submit')}
      </Button>

      {githubEnabled && (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={handleGithub}
          data-testid="login-github"
        >
          {t('continueWithGithub')}
        </Button>
      )}

      {oidcEnabled && (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={handleOidc}
          data-testid="login-oidc"
        >
          {t('continueWithProvider', { provider: oidcName })}
        </Button>
      )}

      <p className="text-center text-sm text-muted-foreground">
        {t.rich('noAccount', {
          link: (chunks) => (
            <Link
              href={authHref('/register', returnPath)}
              className="font-medium text-primary hover:underline"
            >
              {chunks}
            </Link>
          ),
        })}
      </p>
    </form>
  );
}
