import { clsx } from 'clsx';
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'dark';

const VARIANT: Record<Variant, string> = {
  primary: 'bg-accent text-white font-medium hover:brightness-110 btn-sweep',
  secondary: 'border border-control bg-surface text-fg hover:bg-raised',
  ghost: 'text-accent font-medium hover:bg-raised',
  danger: 'border border-[#C9737F] bg-surface text-danger hover:bg-danger-bg',
  dark: 'bg-fg text-white font-medium hover:bg-fg-2',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'md' | 'lg' }) {
  return (
    <button
      {...props}
      className={clsx(
        'inline-flex cursor-pointer items-center justify-center gap-2 rounded transition-[filter,background-color] active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60',
        size === 'lg' ? 'h-[42px] px-4 text-sm' : 'h-8 px-3',
        VARIANT[variant],
        className,
      )}
    />
  );
}

export function Field({ label, htmlFor, hint, error, children }: { label: string; htmlFor: string; hint?: ReactNode; error?: string | undefined; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={htmlFor} className="font-medium">
          {label}
        </label>
        {hint && <span className="text-xs text-muted">{hint}</span>}
      </div>
      {children}
      {error && <span className="text-xs text-danger">{error}</span>}
    </div>
  );
}

export function Input({ className, invalid, ...props }: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  return (
    <input
      {...props}
      aria-invalid={invalid || undefined}
      className={clsx('h-8 rounded border bg-surface px-2.5 text-fg placeholder:text-muted', invalid ? 'border-[#B23A48]' : 'border-control', className)}
    />
  );
}

export function Kbd({ children, dark }: { children: ReactNode; dark?: boolean }) {
  return (
    <kbd className={clsx('rounded-sm border border-b-2 px-1.5 font-mono text-[11px]', dark ? 'border-white/30 text-white/80' : 'border-control bg-surface text-muted')}>
      {children}
    </kbd>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <div role="status" className="flex items-center gap-2 text-muted">
      <span className="size-3.5 animate-spin rounded-full border-2 border-control border-t-accent" />
      {label}
    </div>
  );
}

export function Banner({ tone, children, action }: { tone: 'warn' | 'danger' | 'neutral'; children: ReactNode; action?: ReactNode }) {
  const tones = {
    warn: 'bg-warn-bg border-warn-line text-warn-fg',
    danger: 'bg-danger-bg border-danger-line text-[#5C1520]',
    neutral: 'bg-hk-ooo border-hk-ooo-line text-fg-2',
  };
  return (
    <div role="status" className={clsx('flex flex-wrap items-center gap-2.5 border-b px-4 py-2', tones[tone])}>
      <span className="min-w-0">{children}</span>
      {action && <span className="ml-auto">{action}</span>}
    </div>
  );
}

export function Logo({ size = 22 }: { size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="flex flex-none items-center justify-center rounded bg-accent font-bold text-white"
      style={{ width: size, height: size, fontSize: Math.round(size / 2) }}
    >
      K
    </span>
  );
}
