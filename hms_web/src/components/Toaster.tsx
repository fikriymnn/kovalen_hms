import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

type Kind = 'info' | 'ok' | 'warn' | 'error';
interface Toast {
  id: number;
  title: string;
  body?: string | undefined;
  kind: Kind;
  time: string;
}

const ToastContext = createContext<(t: { title: string; body?: string; kind?: Kind }) => void>(() => undefined);
let seq = 0;

const DOT: Record<Kind, string> = { info: 'bg-[#7FA6E0]', ok: 'bg-[#54BA7C]', warn: 'bg-[#E0B565]', error: 'bg-[#E07A86]' };

/** Notifikasi kecil di pojok kanan bawah: maksimal 3, hilang sendiri setelah 5 detik. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((t: { title: string; body?: string; kind?: Kind }) => {
    const id = ++seq;
    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    setToasts((prev) => [{ id, title: t.title, body: t.body, kind: t.kind ?? 'info', time }, ...prev].slice(0, 3));
    setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 5000);
  }, []);
  const value = useMemo(() => push, [push]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed right-6 bottom-6 z-50 flex w-80 max-w-[calc(100%-3rem)] flex-col gap-2">
        {toasts.map((t) => (
          <div key={t.id} className="anim-toast pointer-events-auto flex items-start gap-2.5 rounded bg-[#141312] px-3 py-2.5 text-[#F2EFEA] shadow-[0_8px_24px_rgb(20_19_18/0.25)]">
            <span className={`mt-1.5 size-2 flex-none rounded-full ${DOT[t.kind]}`} />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium">{t.title}</span>
              {t.body && <span className="text-xs text-[#A39D96]">{t.body}</span>}
            </span>
            <span className="num ml-auto text-[11px] text-[#A39D96]">{t.time}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
