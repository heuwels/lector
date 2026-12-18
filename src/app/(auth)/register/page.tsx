'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { pendingSignupLanguage, withSignupLanguage } from '@/i18n/signup-language';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import TurnstileWidget, { turnstileSiteKey } from '@/components/TurnstileWidget';
import { useTranslations } from '@/i18n';
import { authClient } from '@/lib/auth-client';
import { fetchSignupOffer, type SignupOffer } from '@/lib/billing';
import { authHref, sanitizeAuthReturnPath } from '@/lib/auth-return';

/** Where a visitor who wants the free option goes. */
const SELF_HOST_URL = 'https://lector.dev/docs/installation/';

export default function RegisterPage() {
  return (
    <Suspense fallback={null}>
      <RegisterForm />
    </Suspense>
  );
}

function RegisterForm() {
  const router = useRouter();
  const t = useTranslations('auth.register');
  const params = useSearchParams();
  const { data: session, isPending } = authClient.useSession();
  const returnPath = sanitizeAuthReturnPath(params.get('next'));
  const destination = returnPath ?? '/';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaRound, setCaptchaRound] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  // What a new account gets here. Null until the API answers, and on a
  // deployment with no billing the answer is "not paid", so no notice shows.
  const [offer, setOffer] = useState<SignupOffer | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchSignupOffer().then((result) => {
      if (!cancelled) setOffer(result);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isPending && session) router.replace(destination);
  }, [destination, isPending, session, router]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);

    const { error } = await authClient.signUp.email({
      name: name.trim() || email.split('@')[0],
      email,
      password,
      // Absolute: the verification link lives on the API origin and redirects
      // here after confirming; a bare '/' would resolve against the API.
      // The link can open in a different browser, so it carries the language
      // that this browser has from a `lang` link.
      callbackURL: withSignupLanguage(
        `${window.location.origin}${destination}`,
        pendingSignupLanguage(),
      ),
      fetchOptions: {
        headers: captchaToken ? { 'x-captcha-response': captchaToken } : {},
      },
    });

    setSubmitting(false);
    if (error) {
      setCaptchaToken('');
      setCaptchaRound((r) => r + 1);
      toast.error(error.message ?? t('failed'));
      return;
    }
    setSentTo(email);
  }

  if (sentTo) {
    return (
      <div className="space-y-4" data-testid="register-check-email">
        <h2 className="text-lg font-semibold text-foreground">{t('checkInboxHeading')}</h2>
        <p className="text-sm text-muted-foreground">
          {t.rich('verificationSent', {
            email: sentTo,
            highlight: (chunks) => <span className="font-medium text-foreground">{chunks}</span>,
          })}
        </p>
        <Button className="w-full" onClick={() => router.push(authHref('/login', returnPath))}>
          {t('goToSignIn')}
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <h2 className="text-lg font-semibold text-foreground">{t('heading')}</h2>

      {offer?.paid && (
        <div
          className="rounded-xl border border-border bg-[var(--primary-soft)] px-4 py-3 text-sm"
          data-testid="register-price-notice"
        >
          <p className="font-semibold text-foreground">{t('paidHeading')}</p>
          <p className="mt-1 text-muted-foreground">
            {offer.trial ? t('priceWithTrial') : t('price')}
          </p>
          <p className="mt-2 text-muted-foreground">
            {t.rich('selfHost', {
              link: (chunks) => (
                <a
                  href={SELF_HOST_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-primary hover:underline"
                  data-testid="register-self-host-link"
                >
                  {chunks}
                </a>
              ),
            })}
          </p>
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="name">{t('name')}</Label>
        <Input
          id="name"
          autoComplete="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          data-testid="register-name"
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="email">{t('email')}</Label>
        <Input
          id="email"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          data-testid="register-email"
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="password">{t('password')}</Label>
        <Input
          id="password"
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          data-testid="register-password"
        />
        <p className="text-xs text-muted-foreground">{t('passwordHint')}</p>
      </div>

      <TurnstileWidget key={captchaRound} onToken={setCaptchaToken} />

      <Button
        type="submit"
        className="w-full"
        disabled={submitting || (!!turnstileSiteKey() && !captchaToken)}
        data-testid="register-submit"
      >
        {submitting ? t('submitting') : offer?.paid ? t('submitPaid') : t('submit')}
      </Button>

      <p className="text-center text-sm text-muted-foreground">
        {t.rich('haveAccount', {
          link: (chunks) => (
            <Link
              href={authHref('/login', returnPath)}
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
