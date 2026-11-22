import { Link, useNavigate } from '@tanstack/react-router';
import { clsx } from 'clsx';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import { LangSwitch } from '../components/LangSwitch';
import { Button, Kbd, Logo } from '../components/ui';
import { recall } from '../lib/device';
import { THEMES, applyTheme } from '../theme/themes';

export function SelectPropertyPage() {
  const { t, i18n } = useTranslation();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const properties = user?.properties ?? [];
  const last = recall('hms.lastProperty');
  const [active, setActive] = useState(() => Math.max(0, properties.findIndex((p) => p.code === last)));

  useEffect(() => applyTheme('maroon'), []);

  const open = (code: string) => void navigate({ to: '/h/$code/rack', params: { code } });

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === 'ArrowDown') setActive((i) => Math.min(properties.length - 1, i + 1));
      else if (e.key === 'ArrowUp') setActive((i) => Math.max(0, i - 1));
      else if (e.key === 'Enter' && properties[active]) open(properties[active].code);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const lang = i18n.language === 'en' ? 'en' : 'id';
  return (
    <div className="flex min-h-screen flex-col bg-bg">
      <header className="flex h-12 items-center justify-between gap-4 border-b border-line bg-surface px-6">
        <div className="flex items-center gap-2.5">
          <Logo />
          <span className="font-semibold">{t('app.name')}</span>
        </div>
        <div className="flex items-center gap-4">
          <span className="text-muted">
            {user?.fullName} · <span className="font-mono">{user?.username}</span>
          </span>
          <LangSwitch />
          <Button variant="ghost" onClick={() => void logout()}>
            {t('common.logout')}
          </Button>
        </div>
      </header>
      <main className="flex flex-1 justify-center px-6 py-14">
        <div className="anim-rise flex w-full max-w-[880px] flex-col gap-5">
          <div className="flex flex-col gap-1.5">
            <h1 className="m-0 text-[22px] font-semibold tracking-[-0.01em]">{t('selectProperty.title')}</h1>
            <p className="m-0 text-muted">{t('selectProperty.subtitle', { org: user?.organization.name, count: properties.length })}</p>
          </div>
          <div className="overflow-x-auto rounded border border-line bg-surface">
            <table className="w-full min-w-[640px] border-collapse">
              <thead>
                <tr className="bg-raised text-left text-muted">
                  <th className="w-24 border-b border-line px-4 py-2.5 font-medium">{t('selectProperty.code')}</th>
                  <th className="border-b border-line px-4 py-2.5 font-medium">{t('selectProperty.hotel')}</th>
                  <th className="border-b border-line px-4 py-2.5 font-medium">{t('selectProperty.role')}</th>
                  <th className="w-24 border-b border-line px-4 py-2.5">
                    <span className="sr-only">{t('selectProperty.open')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {properties.map((p, i) => (
                  <tr
                    key={p.id}
                    onMouseEnter={() => setActive(i)}
                    className={clsx('transition-colors', i === active && 'bg-[color-mix(in_srgb,var(--accent)_6%,white)] shadow-[inset_3px_0_0_var(--accent)]')}
                  >
                    <td className="border-b border-line-soft px-4 py-3.5 font-mono font-medium">{p.code}</td>
                    <td className="border-b border-line-soft px-4 py-3.5">
                      <div className="font-medium">{p.name}</div>
                      <div className="flex items-center gap-1.5 text-xs text-muted">
                        <span className="size-2 rounded-full" style={{ background: THEMES[p.theme].accent }} aria-hidden="true" />
                        {THEMES[p.theme].name[lang]}
                      </div>
                    </td>
                    <td className="border-b border-line-soft px-4 py-3.5">{p.role.name[lang] ?? p.role.name.id ?? p.role.code}</td>
                    <td className="border-b border-line-soft px-4 py-3.5 text-right">
                      <Link
                        to="/h/$code/rack"
                        params={{ code: p.code }}
                        className={clsx('inline-block rounded px-3 py-1.5 font-medium no-underline', i === active ? 'bg-accent text-white' : 'border border-control text-fg')}
                      >
                        {t('selectProperty.open')}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <span className="text-xs text-muted">
            <Kbd>↑</Kbd> <Kbd>↓</Kbd> {t('selectProperty.hint')} · <Kbd>Enter</Kbd> {t('selectProperty.hintOpen')}
          </span>
        </div>
      </main>
    </div>
  );
}
