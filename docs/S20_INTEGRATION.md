# S20 — client wiring (registry + nav files were not in the upload)

1. `client/src/pages/registry.tsx`: register
   - `/hr/salary` -> `pages/hr/SalaryRunPage` (default export)
   - `/admin/payroll` -> `pages/admin/PayrollPage` (default export)
2. `client/src/nav.ts`: add `Salary` (`/hr/salary`, phase S20) to the HR portal and `Payroll` (`/admin/payroll`, phase S20) to the admin portal if they are still placeholders.
3. The Approve / Mark paid / edit controls are driven by `permissions` in `GET /api/payroll/runs/:id` (computed with `can()` on the server), so there are no role checks in the client.
4. Check: `hr1` /hr/salary -> create the current month -> add a bonus -> Send for approval; `president` /admin/payroll -> Approve; `cfo` -> Mark paid; `intern_a1` /intern/salary history shows `paid`.
