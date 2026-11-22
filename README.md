# Kovalen HMS

**HMS by Kovalen Teknologi** — sistem manajemen hotel on-premise, offline-first, dari reservasi sampai back office accounting (USALI).

## Dokumentasi

| File | Isi |
| --- | --- |
| [docs/01-rencana-proyek.md](docs/01-rencana-proyek.md) | Rencana proyek: prinsip, modul, arsitektur, lisensi, deployment, server, harga, roadmap, keputusan |
| [docs/02-katalog-fitur.md](docs/02-katalog-fitur.md) | Katalog fitur lengkap dengan kode backlog dan fase, standar internasional, pembeda |

## Stack

- Backend: Node.js + Express.js (TypeScript), Prisma, PostgreSQL 16, Redis + BullMQ, Socket.IO, Docker Compose
- Web app staf (front office, back office, setup): Vite + React + TypeScript + Tailwind CSS, disajikan server hotel
- Aplikasi mobile (housekeeping, engineering, POS tablet, dashboard GM): Flutter (Android/iOS), mulai Fase 1
- Realtime: Socket.IO di LAN hotel; FCM hanya untuk notifikasi mobile saat aplikasi di background
- Cloud Hub dan booking engine: VPS Kovalen
- Bahasa: Indonesia + English

## Struktur folder

```
kovalen_hms/
├── docs/                  # dokumentasi proyek (rencana, katalog fitur, keputusan, progres)
├── docker/                # compose.dev.yml: db, redis, api, web
├── hms_api/               # backend Express.js + Prisma (server lokal hotel)
├── hms_web/               # web app staf (Vite + React + Tailwind)
├── packages/api_contract/ # openapi.json: sumber tipe klien web dan mobile
├── hms_app/               # aplikasi Flutter mobile (Fase 1)
├── hms_agent/             # Kovalen Agent: heartbeat, update, backup (nanti)
├── hms_cloud/             # Kovalen Cloud Hub: Super Admin, lisensi, rilis, relay (nanti)
└── hms_booking/           # booking engine tamu (Fase 3)
```

## Menjalankan untuk pengembangan

```bash
docker compose -f docker/compose.dev.yml up -d
```

| Alamat | Isi |
| --- | --- |
| http://localhost:5173 | Web app (login: `owner`) |
| http://localhost:3000/api/docs | Dokumentasi API (Scalar) |

Detail: [hms_api/README.md](hms_api/README.md), [hms_web/README.md](hms_web/README.md).
