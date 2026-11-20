import express from 'express';
import request from 'supertest';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { requireAuth } from '../src/core/auth/middleware.js';
import { checkPasswordPolicy, hashPassword, verifyPassword } from '../src/core/auth/password.js';
import { TokenService, hashRefreshToken } from '../src/core/auth/tokens.js';
import { errorHandler } from '../src/core/errors/error-handler.js';

const tokens = new TokenService('test-secret-yang-panjangnya-minimal-32-karakter', 900, 30);
const claims = { userId: 'u1', organizationId: 'o1', deviceId: null, sessionId: 's1', mustChangePassword: false };

describe('kebijakan password', () => {
  it('menerima password kuat', () => {
    expect(checkPasswordPolicy('KamarNyaman2026', { username: 'owner' })).toEqual([]);
  });

  it('melaporkan semua pelanggaran', () => {
    expect(checkPasswordPolicy('owner', { username: 'owner' })).toEqual(['MIN_LENGTH', 'NEEDS_DIGIT', 'CONTAINS_USERNAME']);
    expect(checkPasswordPolicy('1234567890', { username: 'fikri' })).toEqual(['NEEDS_LETTER']);
    expect(checkPasswordPolicy('Rahasia2026x', { username: 'fikri', currentPassword: 'Rahasia2026x' })).toEqual(['SAME_AS_CURRENT']);
  });

  it('hash argon2id dan verifikasi', async () => {
    const h = await hashPassword('Rahasia2026x');
    expect(h).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(h, 'Rahasia2026x')).toBe(true);
    expect(await verifyPassword(h, 'salah')).toBe(false);
    expect(await verifyPassword('bukan-hash', 'apa saja')).toBe(false);
  });
});

describe('TokenService', () => {
  it('access token bisa diverifikasi dan berisi klaim yang sama', async () => {
    const token = await tokens.signAccessToken(claims);
    expect(await tokens.verifyAccessToken(token)).toEqual(claims);
  });

  it('menolak token dengan secret lain atau yang diubah', async () => {
    const other = new TokenService('secret-lain-yang-juga-panjangnya-minimal-32', 900, 30);
    const token = await other.signAccessToken(claims);
    await expect(tokens.verifyAccessToken(token)).rejects.toMatchObject({ code: 'TOKEN_INVALID' });

    const valid = await tokens.signAccessToken(claims);
    const tampered = valid.slice(0, -2) + (valid.endsWith('A') ? 'BB' : 'AA');
    await expect(tokens.verifyAccessToken(tampered)).rejects.toMatchObject({ code: 'TOKEN_INVALID' });
  });

  it('menolak token kedaluwarsa', async () => {
    const shortLived = new TokenService('test-secret-yang-panjangnya-minimal-32-karakter', 1, 30);
    const token = await shortLived.signAccessToken(claims);
    await new Promise((r) => setTimeout(r, 2100));
    await expect(tokens.verifyAccessToken(token)).rejects.toMatchObject({ code: 'TOKEN_INVALID' });
  });

  it('refresh token acak; yang disimpan hanya hash SHA-256', () => {
    const a = tokens.generateRefreshToken();
    const b = tokens.generateRefreshToken();
    expect(a.token).not.toBe(b.token);
    expect(a.tokenHash).toBe(hashRefreshToken(a.token));
    expect(a.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('middleware requireAuth', () => {
  const app = express();
  app.get('/biasa', requireAuth(tokens), (_req, res) => res.json({ ok: true }));
  app.get('/boleh-pending', requireAuth(tokens, { allowPasswordChangePending: true }), (req, res) => res.json({ user: req.auth?.userId }));
  app.use(errorHandler(pino({ level: 'silent' })));

  it('401 tanpa header Authorization', async () => {
    const res = await request(app).get('/biasa');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('pesan error mengikuti Accept-Language', async () => {
    const id = await request(app).get('/biasa');
    const en = await request(app).get('/biasa').set('Accept-Language', 'en-US,en;q=0.9');
    expect(id.body.error.message).toBe('Silakan login terlebih dahulu');
    expect(en.body.error.message).toBe('Please log in first');
  });

  it('user wajib ganti password diblokir dari endpoint biasa, tapi boleh ke endpoint pending', async () => {
    const token = await tokens.signAccessToken({ ...claims, mustChangePassword: true });
    const blocked = await request(app).get('/biasa').set('Authorization', `Bearer ${token}`);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');

    const allowed = await request(app).get('/boleh-pending').set('Authorization', `Bearer ${token}`);
    expect(allowed.status).toBe(200);
    expect(allowed.body.user).toBe('u1');
  });
});
