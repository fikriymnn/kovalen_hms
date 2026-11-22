import { useNavigate } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { isApiError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { Button, Field, Input, Logo } from '../components/ui';

export function ChangePasswordPage() {
  const { t } = useTranslation();
  const { changePassword, user, logout } = useAuth();
  const navigate = useNavigate();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (next !== confirm) {
      setError(t('changePassword.mismatch'));
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await changePassword(current, next);
      await navigate({ to: '/' });
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.network'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-6">
      <form onSubmit={submit} className="anim-rise flex w-full max-w-[380px] flex-col gap-4 rounded border border-line bg-surface p-6">
        <div className="flex items-center gap-2.5">
          <Logo />
          <span className="font-semibold">{t('app.name')}</span>
          <span className="ml-auto text-muted">{user?.username}</span>
        </div>
        <div className="flex flex-col gap-1">
          <h1 className="m-0 text-xl font-semibold">{t('changePassword.title')}</h1>
          <p className="m-0 text-muted">{t('changePassword.subtitle')}</p>
        </div>
        <Field label={t('changePassword.current')} htmlFor="cur">
          <Input id="cur" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field label={t('changePassword.next')} htmlFor="new">
          <Input id="new" type="password" autoComplete="new-password" required value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <Field label={t('changePassword.confirm')} htmlFor="new2">
          <Input id="new2" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <p className="m-0 text-xs text-muted">{t('changePassword.rules')}</p>
        {error && (
          <div role="alert" className="rounded border border-danger-line bg-danger-bg px-3 py-2.5 text-[#5C1520]">
            {error}
          </div>
        )}
        <div className="flex justify-between gap-2">
          <Button type="button" variant="ghost" onClick={() => void logout()}>
            {t('common.logout')}
          </Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {t('changePassword.submit')}
          </Button>
        </div>
      </form>
    </div>
  );
}
