# Kovalen HMS

**HMS by Kovalen Teknologi** — sistem manajemen hotel on-premise, offline-first, dari reservasi sampai back office accounting (USALI).

## Dokumentasi

| File | Isi |
| --- | --- |
| [docs/01-rencana-proyek.md](docs/01-rencana-proyek.md) | Rencana proyek: prinsip, modul, arsitektur, lisensi, deployment, server, harga, roadmap, keputusan |
| [docs/02-katalog-fitur.md](docs/02-katalog-fitur.md) | Katalog fitur lengkap dengan kode backlog dan fase, standar internasional, pembeda |

Versi kolaboratif (bisa dikomentari): https://claude.ai/artifact/H3iZtDT4cym1kmpjhfKRWv

## Stack

- Backend: Node.js + Express.js (TypeScript), Prisma, PostgreSQL 16, Redis + BullMQ, Socket.IO, Docker Compose
- Aplikasi staf: Flutter (Windows + Android), Riverpod, Drift
- Cloud Hub dan booking engine: VPS Kovalen, Next.js
- Bahasa: Indonesia + English

## Rencana struktur folder

```
kovalen_hms/
├── docs/            # dokumentasi proyek (rencana, katalog fitur, keputusan, progres)
├── hms_api/         # backend Express.js + Prisma (server lokal hotel)
├── hms_app/         # aplikasi Flutter Windows + Android
├── hms_agent/       # Kovalen Agent: heartbeat, update, backup
├── hms_cloud/       # Kovalen Cloud Hub: Super Admin, lisensi, rilis, relay
└── hms_booking/     # booking engine tamu (Next.js)
```

Folder kode dibuat saat pengerjaan Fase 0 dimulai.
