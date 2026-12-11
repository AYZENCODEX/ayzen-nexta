# Nexta

Internship / HR operating system. Express + Postgres API (`server/`, `db/`, `shared/`) and a Vite + React client (`client/`).

- API + DB: Render (`npm start`, runs migrations first)
- Frontend: Vercel (static build of `client/`, `/api/*` proxied to the Render API)

Local: copy `.env.example` to `.env`, `npm install`, `npm run db:migrate`, `npm run db:seed`, `npm run dev`.
