import { useMutation } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { useEffect, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { api, isApiError, unwrap } from '../api/client';
import { can, useAuth } from '../auth/AuthProvider';
import { useToast } from '../components/Toaster';
import { Button } from '../components/ui';
import { usePropertyFromRoute } from '../lib/property';
import { ph } from '../lib/queries';
import { THEME_IDS, THEMES, applyTheme, themeVars, type ThemeId } from '../theme/themes';

export function AppearancePage() {
  const { t, i18n } = useTranslation();
  const property = usePropertyFromRoute();
  const { reloadProfile } = useAuth();
  const toast = useToast();
  const [picked, setPicked] = useState<ThemeId>(property.theme);
  const lang = i18n.language === 'en' ? 'en' : 'id';
  const canEdit = can(property, 'setting:update');

  // Tema hotel diganti dari perangkat lain → ikuti (pola "state turunan" React, tanpa effect)
  const [hotelTheme, setHotelTheme] = useState(property.theme);
  if (hotelTheme !== property.theme) {
    setHotelTheme(property.theme);
    setPicked(property.theme);
  }
  // Pratinjau langsung di seluruh aplikasi; kembali ke tema hotel bila keluar tanpa menyimpan
  useEffect(() => {
    applyTheme(picked);
  }, [picked]);
  useEffect(() => () => applyTheme(property.theme), [property.theme]);

  const save = useMutation({
    mutationFn: async () =>
      unwrap(await api.PUT('/api/v1/settings/{key}', { params: { header: ph(property.id), path: { key: 'appearance.theme' } }, body: { value: picked } })),
    onSuccess: async () => {
      await reloadProfile();
      toast({ title: t('appearance.applied', { name: THEMES[picked].name[lang] }), kind: 'ok' });
    },
    onError: (err) => toast({ title: isApiError(err) ? err.message : t('errors.generic'), kind: 'error' }),
  });

  const current = THEMES[picked];
  return (
    <div className="flex flex-col gap-5 px-6 pt-5 pb-7">
      <div className="flex flex-col gap-1">
        <div className="text-xs text-muted">{t('appearance.breadcrumb')}</div>
        <h1 className="m-0 text-xl font-semibold tracking-[-0.01em]">{t('appearance.title')}</h1>
        <p className="m-0 max-w-[720px] leading-normal text-fg-2">{t('appearance.subtitle')}</p>
      </div>

      <div className="flex flex-wrap items-start gap-6">
        <div role="radiogroup" aria-label={t('appearance.title')} className="grid min-w-0 flex-[1_1_380px] grid-cols-2 gap-2.5">
          {THEME_IDS.map((id) => {
            const th = THEMES[id];
            const on = id === picked;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={!canEdit && !on}
                onClick={() => setPicked(id)}
                className={clsx(
                  'flex cursor-pointer flex-col overflow-hidden rounded border bg-surface text-left transition-[transform,box-shadow] hover:-translate-y-0.5 disabled:cursor-default disabled:opacity-60',
                  on ? 'border-fg shadow-[0_0_0_1px_var(--color-fg)]' : 'border-line',
                )}
              >
                <span className="flex h-[72px] border-b border-line-soft bg-bg">
                  <span className="w-[36%]" style={{ background: th.side, borderRight: `1px solid ${th.sideLine}`, boxShadow: `inset 0 22px 0 -16px ${th.sideRaised}` }} />
                  <span className="flex flex-1 flex-col gap-1.5 p-2">
                    <span className="h-1.5 w-3/5 rounded-[2px] bg-line" />
                    <span className="flex gap-1">
                      <span className="h-3 w-[18px] rounded-[2px] bg-hk-occ" />
                      <span className="h-3 w-[18px] rounded-[2px] bg-hk-vc" />
                      <span className="h-3 w-[18px] rounded-[2px] bg-hk-vd" />
                    </span>
                    <span className="mt-auto h-2.5 w-[42%] rounded-[2px]" style={{ background: th.accent }} />
                  </span>
                </span>
                <span className="flex items-center justify-between gap-2 px-3 py-2.5">
                  <span className="flex flex-col">
                    <span className="font-medium">{th.name[lang]}</span>
                    <span className="text-xs text-muted">{id === property.theme ? t('appearance.current') : th.desc[lang]}</span>
                  </span>
                  <span className={clsx('size-3.5 flex-none rounded-full', on ? 'border-4 border-fg' : 'border border-hk-ooo-line')} />
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex min-w-0 flex-[1_1_480px] flex-col gap-2.5">
          <span className="text-xs text-muted">
            {t('appearance.preview')} · {current.name[lang]}
          </span>
          <div className="flex min-h-[340px] overflow-hidden rounded border border-line bg-bg" style={themeVars(current) as CSSProperties}>
            <div className="flex w-[180px] flex-none flex-col gap-0.5 border-r border-side-line bg-side px-2.5 py-3.5">
              <span className="px-1.5 pb-3 font-semibold text-side-strong">{t('app.name')}</span>
              <span className="rounded px-2.5 py-1.5 text-side-fg">{t('nav.dashboard')}</span>
              <span className="rounded bg-side-raised px-2.5 py-1.5 font-medium text-side-strong shadow-[inset_3px_0_0_var(--side-accent)]">{t('nav.roomRack')}</span>
              <span className="rounded px-2.5 py-1.5 text-side-fg">{t('nav.housekeeping')}</span>
              <span className="mt-auto border-t border-side-line px-2.5 pt-2.5 text-xs text-side-muted">{property.code}</span>
            </div>
            <div className="flex flex-1 flex-col gap-3 p-4">
              <div className="flex items-center justify-between">
                <span className="font-semibold">{t('rack.title')}</span>
                <span className="rounded bg-accent px-3 py-1.5 font-medium text-white">Check-in</span>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {(['OCC', 'READY', 'OCC', 'DIRTY', 'OOO'] as const).map((g, i) => (
                  <span key={i} className={clsx('num rounded border p-2 font-semibold', GROUP_CLASS[g], i === 1 && 'shadow-[0_0_0_2px_var(--accent)]')}>
                    {101 + i}
                  </span>
                ))}
              </div>
              <span className="font-medium text-accent">{t('common.reload')}</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-muted">{canEdit ? '' : t('appearance.noPermission')}</span>
            {canEdit && (
              <Button variant="dark" disabled={picked === property.theme || save.isPending} onClick={() => save.mutate()}>
                {t('appearance.apply')}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const GROUP_CLASS = {
  READY: 'bg-hk-vc border-hk-vc-line text-hk-vc-fg',
  DIRTY: 'bg-hk-vd border-hk-vd-line text-hk-vd-fg',
  OCC: 'bg-hk-occ border-hk-occ-line text-hk-occ-fg',
  OOO: 'bg-hk-ooo border-hk-ooo-line text-hk-ooo-fg',
} as const;
