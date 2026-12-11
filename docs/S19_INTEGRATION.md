# S19 — client wiring (registry + nav files were not in the upload)

1. `client/src/pages/registry.tsx`: register
   - `/intern/salary` -> `pages/intern/SalaryPage` (default export)
   - `/admin/settings` -> `pages/admin/SettingsPage` (default export). Roles without `settings:edit` can open it but get 403 on Save; hide the nav item for them if you prefer.
2. `client/src/nav.ts`: if the intern `Salary` item (phase S19) and admin `Settings` item (phase S23) are still placeholders, point them at the routes above.
3. S23 will turn `SettingsPage` into tabs and keep `<SalaryRulesTab />` as the "Salary rules" tab.
4. Check: `ceo` -> /admin/settings -> default `36 / 100 / 3000` -> Save; `intern_a1` with 12 verified points sees `12 / 36`, 33 %, "not yet met", estimate Tk 1,200.00.
