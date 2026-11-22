import { clsx } from 'clsx';
import { useTranslation } from 'react-i18next';
import { setLang, type Lang } from '../i18n';

export function LangSwitch() {
  const { i18n } = useTranslation();
  return (
    <div role="group" aria-label="Bahasa / Language" className="flex overflow-hidden rounded border border-control text-xs">
      {(['id', 'en'] as Lang[]).map((l) => (
        <button
          key={l}
          type="button"
          aria-pressed={i18n.language === l}
          onClick={() => setLang(l)}
          className={clsx('cursor-pointer px-2.5 py-1 uppercase', i18n.language === l ? 'bg-fg text-white' : 'bg-surface text-fg')}
        >
          {l}
        </button>
      ))}
    </div>
  );
}
