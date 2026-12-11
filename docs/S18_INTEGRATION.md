# S18 — client wiring (3 small edits; those files were not in the upload)

## 1. `client/src/pages/intern/MyUsersPage.tsx` (the S11 "Sale logging comes next" notice)
```tsx
import { LogSaleModal } from '../../components/sales/LogSaleModal';
import { LogSaleBadge, useUnloggedLeadIds } from '../../components/sales/LogSaleBadge';
import { SalesStrip } from '../../components/sales/SalesStrip';

const [saleFor, setSaleFor] = useState<{ id: string; username?: string | null; phone?: string | null } | null>(null);
const unlogged = useUnloggedLeadIds();

// 1) where S11 shows the "Sale logging comes next" notice, after a successful status change to 'sold':
if (to === 'sold') setSaleFor({ id: lead.id, username: lead.username, phone: lead.phone });
//    (delete the old notice)

// 2) in the row, next to the status chip:
{lead.status === 'sold' && <LogSaleBadge leadId={lead.id} unlogged={unlogged} onClick={() => setSaleFor(lead)} />}

// 3) at the top of the page: <SalesStrip />   and at the end of the JSX:
{saleFor && <LogSaleModal lead={saleFor} onClose={() => setSaleFor(null)} />}
```
`useLogSale` invalidates `['sales']`, so the badge and strip refresh by themselves. If your leads query also needs a refresh, pass `onLogged`.

## 2. `client/src/pages/registry.tsx` — register the page
Add `/manager/sales` -> `pages/manager/SalesPage` (default export), same way the other manager pages are registered. The nav entry (`Sales`, `/manager/sales`, phase S18) already exists in `nav.ts`.
HR and CRO hold `sale:verify` too; add `/hr/sales` the same way if HR should get a nav item (not required by S18).

## 3. Done-when click path
intern_a1 -> lead to `sold` -> modal -> 6 months -> manager1 `/manager/sales` -> Verify -> intern_a1 strip shows 3 points.
