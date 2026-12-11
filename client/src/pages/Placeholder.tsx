import type { NavItem } from '../nav';
import { Card, EmptyState } from '../components/ui';

export default function Placeholder({ item }: { item: NavItem }) {
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{item.label}</h1>
      <Card><EmptyState title={`Coming in ${item.phase}`} hint={`${item.label} page is not built yet.`} /></Card>
    </div>
  );
}
