import { hash, verify } from '@node-rs/argon2';

/** argon2id dengan parameter default OWASP (m=19 MiB, t=2, p=1). */
export const hashPassword = (password: string): Promise<string> => hash(password);

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

/** Hash tiruan untuk menyamakan waktu respons saat username tidak ada (mencegah enumerasi user). */
let dummyHash: Promise<string> | undefined;
export async function burnPasswordCheck(password: string): Promise<void> {
  dummyHash ??= hash('kovalen-dummy-password');
  await verifyPassword(await dummyHash, password);
}

export type PasswordViolation = 'MIN_LENGTH' | 'NEEDS_LETTER' | 'NEEDS_DIGIT' | 'CONTAINS_USERNAME' | 'SAME_AS_CURRENT';

export const PASSWORD_MIN_LENGTH = 10;

export function checkPasswordPolicy(password: string, ctx: { username: string; currentPassword?: string }): PasswordViolation[] {
  const violations: PasswordViolation[] = [];
  if (password.length < PASSWORD_MIN_LENGTH) violations.push('MIN_LENGTH');
  if (!/\p{L}/u.test(password)) violations.push('NEEDS_LETTER');
  if (!/\d/.test(password)) violations.push('NEEDS_DIGIT');
  if (ctx.username.length >= 3 && password.toLowerCase().includes(ctx.username.toLowerCase())) violations.push('CONTAINS_USERNAME');
  if (ctx.currentPassword !== undefined && password === ctx.currentPassword) violations.push('SAME_AS_CURRENT');
  return violations;
}
