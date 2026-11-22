/** ID perangkat browser (dibuat sekali, disimpan lokal) untuk daftar perangkat di server. */
export function deviceInfo() {
  let id: string;
  try {
    id = localStorage.getItem('hms.deviceId') ?? '';
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem('hms.deviceId', id);
    }
  } catch {
    id = crypto.randomUUID();
  }
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return { id, name: `${browser} · ${navigator.platform || 'web'}`.slice(0, 100), platform: 'web' as const, appVersion: __APP_VERSION__ };
}

export function remember(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // abaikan
  }
}

export function recall(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
