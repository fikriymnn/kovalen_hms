# hms_api

API server lokal Kovalen HMS: Express 5 + TypeScript + Prisma 7 + PostgreSQL 16 + Redis 7.

## Menjalankan untuk pengembangan

Dari root repo:

```bash
docker compose -f docker/compose.dev.yml up -d db redis
cd hms_api
cp .env.example .env
npm install
npm run db:generate
npm run dev
```

Cek: http://localhost:3000/api/v1/health

## Script

| Perintah | Fungsi |
| --- | --- |
| `npm run dev` | Server dengan hot reload (`tsx watch`) |
| `npm run build` / `npm start` | Build ke `dist/` lalu jalankan |
| `npm run typecheck` | Cek tipe TypeScript |
| `npm run lint` | ESLint |
| `npm test` | Vitest + Supertest |
| `npm run db:generate` | Generate Prisma Client ke `src/generated/prisma` |
| `npm run db:migrate` | Buat dan jalankan migrasi (pengembangan) |
| `npm run db:deploy` | Jalankan migrasi (produksi) |

## Endpoint

| Endpoint | Fungsi |
| --- | --- |
| `GET /api/v1/health/live` | Liveness: proses hidup |
| `GET /api/v1/health` | Readiness: cek database dan Redis; 200 `ok` atau 503 `degraded` |

## Struktur

```
src/
├── app.ts            # createApp(): middleware, route, error handler
├── server.ts         # HTTP server + graceful shutdown
├── routes.ts         # mount modul di /api/v1
├── core/             # config, errors, infra, logger
└── modules/<fitur>/  # <fitur>.routes / controller / service / repository / schema
```

Desain lengkap: [docs/03-desain-fase-0.md](../docs/03-desain-fase-0.md).
