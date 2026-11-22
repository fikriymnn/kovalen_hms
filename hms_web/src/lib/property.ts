import { useParams } from '@tanstack/react-router';
import { useAuth, type AccessibleProperty } from '../auth/AuthProvider';

/** Hotel aktif dari URL /h/$code (PropertyLayout sudah memastikan hotel ada). */
export function usePropertyFromRoute(): AccessibleProperty {
  const { code } = useParams({ strict: false }) as { code: string };
  const { user } = useAuth();
  const property = user?.properties.find((p) => p.code === code);
  if (!property) throw new Error(`Hotel ${code} tidak ditemukan`);
  return property;
}
