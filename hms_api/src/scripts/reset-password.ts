/**
 * Reset password user dari server (untuk owner/admin yang lupa password).
 * Hanya bisa dijalankan oleh orang yang punya akses ke server/container, bukan lewat API.
 *
 *   npm run user:reset-password -- <username> [password-baru]
 *
 * Tanpa password-baru, dibuat password acak. User wajib mengganti password saat login berikutnya,
 * kunci akun dibuka, dan semua sesi lama dicabut.
 */
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { recordAudit } from '../core/audit/audit.service.js';
import { hashPassword } from '../core/auth/password.js';
import { createPrismaClient } from '../core/db/prisma.js';

async function main(): Promise<void> {
  const [username, explicitPassword] = process.argv.slice(2);
  if (!username) {
    console.error('Pemakaian: npm run user:reset-password -- <username> [password-baru]');
    process.exit(1);
  }
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL belum diisi');

  const prisma = createPrismaClient(databaseUrl);
  try {
    const user = await prisma.user.findUnique({ where: { username } });
    if (!user) {
      const users = await prisma.user.findMany({ select: { username: true }, orderBy: { username: 'asc' }, take: 20 });
      console.error(`User "${username}" tidak ditemukan.`);
      console.error(users.length ? `User yang ada: ${users.map((u) => u.username).join(', ')}` : 'Belum ada user sama sekali — jalankan: npm run db:seed');
      process.exit(1);
    }

    const password = explicitPassword || randomBytes(12).toString('base64url');
    const passwordHash = await hashPassword(password);

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, mustChangePassword: true, failedLoginCount: 0, lockedUntil: null, version: { increment: 1 } },
      });
      await tx.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await recordAudit(tx, { category: 'AUTH', action: 'auth.password_reset_cli', userId: user.id, reason: 'reset dari server' });
    });

    console.log(`Password user "${username}" direset.`);
    console.log(`  Password : ${password}`);
    console.log('  Wajib diganti saat login berikutnya. Kunci akun dibuka, semua sesi lama dicabut.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
