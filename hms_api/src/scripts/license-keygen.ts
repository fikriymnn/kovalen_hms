/**
 * Buat pasangan key penandatangan lisensi (Ed25519) untuk Kovalen Cloud Hub.
 *   npm run license:keygen
 * Public key → LICENSE_PUBLIC_KEY di server hotel. Private key HANYA disimpan di Cloud Hub
 * (secret manager), tidak pernah di repo atau di server hotel.
 */
import { generateKeyPairSync } from 'node:crypto';

const { privateKey } = generateKeyPairSync('ed25519');
const jwk = privateKey.export({ format: 'jwk' });
console.log(`LICENSE_PUBLIC_KEY=${jwk.x}`);
console.log(`LICENSE_SIGNING_KEY=${jwk.x}:${jwk.d}   # rahasia: hanya untuk Cloud Hub`);
