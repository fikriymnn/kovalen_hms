import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { can, type AccessibleProperty } from '../../auth/AuthProvider';

const TABS = [
  { to: '/h/$code/housekeeping', key: 'board', exact: true },
  { to: '/h/$code/housekeeping/assignments', key: 'assignments' },
  { to: '/h/$code/housekeeping/blocks', key: 'blocks' },
  { to: '/h/$code/housekeeping/discrepancies', key: 'discrepancies' },
  { to: '/h/$code/housekeeping/settings', key: 'settings', perm: 'housekeeping:create' },
] as const;

/** Judul + tab bersama untuk semua layar housekeeping. */
export function HkHeader({ property, title, actions }: { property: AccessibleProperty; title: string; actions?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="text-xs text-muted">{t('hkb.breadcrumb')}</div>
          <h1 className="m-0 text-xl font-semibold tracking-[-0.01em]">{title}</h1>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <nav className="flex flex-wrap gap-1 border-b border-line" aria-label={t('nav.housekeeping')}>
        {TABS.filter((tab) => !('perm' in tab) || can(property, tab.perm)).map((tab) => (
          <Link
            key={tab.key}
            to={tab.to}
            params={{ code: property.code }}
            activeOptions={{ exact: 'exact' in tab }}
            className="-mb-px border-b-2 border-transparent px-3 py-2 text-muted no-underline transition-colors hover:text-fg"
            activeProps={{ className: '!border-accent font-medium !text-fg' }}
          >
            {t(`hkb.tabs.${tab.key}`)}
          </Link>
        ))}
      </nav>
    </div>
  );
}
