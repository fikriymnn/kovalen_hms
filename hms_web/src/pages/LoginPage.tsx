import { useNavigate } from '@tanstack/react-router';
import { ArrowRight } from 'lucide-react';
import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { isApiError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { LangSwitch } from '../components/LangSwitch';
import { Button, Field, Input, Logo } from '../components/ui';
import { formatDate, useLicense } from '../lib/queries';

/** Miniatur room rack yang berdenyut: sel "terisi" bergantian menyala warna aksen. */
const OCCUPIED = new Set([1, 3, 4, 7, 9, 12, 14, 15, 18, 21, 22, 25, 27, 30, 33, 34, 37, 40, 41, 44, 46]);

export function LoginPage() {
  const { t, i18n } = useTranslation();
  const { login } = useAuth();
  const navigate = useNavigate();
  const license = useLicense();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [caps, setCaps] = useState(false);

  const onKey = (e: KeyboardEvent) => setCaps(e.getModifierState('CapsLock'));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const user = await login(username.trim(), password);
      await navigate({ to: user.mustChangePassword ? '/ganti-password' : '/' });
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.network'));
      setPassword('');
    } finally {
      setBusy(false);
    }
  }

  const lic = license.data;
  const licenseText = lic ? (lic.mode === 'FULL' ? t('license.active', { date: formatDate(lic.expiresAt, i18n.language, false) }) : t('license.inactive')) : '…';

  return (
    <div className="flex min-h-screen flex-wrap bg-bg">
      <section className="relative flex min-w-0 flex-[1_1_560px] flex-col justify-between gap-10 overflow-hidden bg-side px-14 py-11 text-side-strong max-sm:px-6">
        <div className="anim-rise flex items-center gap-3" style={{ animationDelay: '.05s' }}>
          <Logo size={32} />
          <div className="flex flex-col">
            <span className="text-base font-semibold">{t('app.name')}</span>
            <span className="text-xs text-side-muted">{t('app.by')}</span>
          </div>
        </div>

        <div className="flex flex-col gap-7">
          <h1 className="anim-rise m-0 max-w-[520px] text-[44px] leading-[1.08] font-semibold tracking-[-0.025em] max-sm:text-[32px]" style={{ animationDelay: '.15s' }}>
            {t('app.tagline')}
          </h1>
          <div aria-hidden="true" className="anim-rise grid max-w-[520px] grid-cols-12 gap-[5px]" style={{ animationDelay: '.3s' }}>
            {Array.from({ length: 48 }, (_, i) => (
              <span
                key={i}
                className="h-[22px] rounded-sm bg-side-raised"
                style={{ animation: `${OCCUPIED.has(i) ? 'cell 4.2s' : 'cell-soft 6s'} ease-in-out ${(((i * 7) % 23) * 0.18).toFixed(2)}s infinite` }}
              />
            ))}
          </div>
        </div>

        <div className="anim-rise flex flex-wrap justify-between gap-4 text-xs text-side-muted" style={{ animationDelay: '.45s' }}>
          <span className="flex items-center gap-2">
            <span className={`size-[7px] rounded-full ${lic?.mode === 'FULL' ? 'anim-pulse bg-[#54BA7C]' : 'bg-[#E0B565]'}`} />
            {t('login.server')} · {window.location.host} · {t('login.license')}: {licenseText}
          </span>
          <span>v{__APP_VERSION__}</span>
        </div>
      </section>

      <section className="flex min-w-0 flex-[1_1_440px] items-center justify-center px-6 py-12">
        <form onSubmit={submit} className="anim-rise flex w-full max-w-[360px] flex-col gap-[18px]" style={{ animationDelay: '.2s' }}>
          <div className="flex items-center justify-between">
            <h2 className="m-0 text-[22px] font-semibold tracking-[-0.01em]">{t('login.title')}</h2>
            <LangSwitch />
          </div>
          <p className="-mt-2 mb-1 text-muted">{t('login.subtitle')}</p>
          <Field label={t('login.username')} htmlFor="username">
            <Input id="username" autoComplete="username" autoFocus required value={username} onChange={(e) => setUsername(e.target.value)} className="h-10 text-sm" />
          </Field>
          <Field label={t('login.password')} htmlFor="password" hint={caps ? t('login.capsLock') : undefined}>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyUp={onKey}
              onKeyDown={onKey}
              className="h-10 text-sm"
            />
          </Field>
          {error && (
            <div role="alert" className="rounded border border-danger-line bg-danger-bg px-3 py-2.5 text-[#5C1520]">
              {error}
            </div>
          )}
          <Button type="submit" variant="primary" size="lg" disabled={busy}>
            {busy ? t('login.submitting') : t('login.submit')}
            {!busy && <ArrowRight size={16} aria-hidden="true" />}
          </Button>
          <span className="border-t border-line pt-3.5 text-xs leading-normal text-muted">{t('login.forgot')}</span>
        </form>
      </section>
    </div>
  );
}
