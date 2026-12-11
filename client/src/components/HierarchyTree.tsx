import { useState } from 'react';
import { MAX_INTERNS_PER_MANAGER } from '../../../shared/roles';
import { useTree, type TreeNode } from '../api';
import { Badge } from './ui';
import { roleLabel, roleTone } from './userUi';

function Node({ node, depth, openDepth, meId }: { node: TreeNode; depth: number; openDepth: number; meId?: string }) {
  const [open, setOpen] = useState(depth < openDepth);
  const hasKids = node.children.length > 0;
  return (
    <li>
      <div className={`flex flex-wrap items-center gap-2 rounded-md px-2 py-1.5 hover:bg-slate-50 ${node.isActive ? '' : 'opacity-50'}`}>
        {hasKids ? (
          <button
            type="button" aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Expand'} ${node.username}`}
            onClick={() => setOpen((o) => !o)}
            className="grid h-5 w-5 place-items-center rounded text-xs text-slate-600 hover:bg-slate-200"
          >
            {open ? '▾' : '▸'}
          </button>
        ) : (
          <span className="inline-block h-5 w-5" aria-hidden />
        )}
        <span className={`text-sm font-medium ${node.isActive ? 'text-slate-900' : 'text-slate-500 line-through'}`}>{node.username}</span>
        {node.id === meId && <span className="text-xs text-indigo-600">(you)</span>}
        {node.fullName && node.fullName !== node.username && <span className="text-xs text-slate-500">{node.fullName}</span>}
        <Badge tone={roleTone(node.role)}>{roleLabel(node.role)}</Badge>
        {node.pool && <Badge tone="yellow">{node.pool}</Badge>}
        {node.internCount > 0 && <Badge tone="blue">{node.internCount} intern{node.internCount === 1 ? '' : 's'}</Badge>}
        {!node.isActive && <Badge>inactive</Badge>}
      </div>
      {hasKids && open && (
        <ul className="ml-3 border-l border-slate-200 pl-3">
          {node.children.map((c) => <Node key={c.id} node={c} depth={depth + 1} openDepth={openDepth} meId={meId} />)}
        </ul>
      )}
    </li>
  );
}

/** Collapsible org tree. Nodes at depth < openDepth start expanded. */
export default function HierarchyTree({ roots, openDepth = 3, meId }: { roots: TreeNode[]; openDepth?: number; meId?: string }) {
  return (
    <ul role="tree" aria-label="Organisation tree">
      {roots.map((r) => <Node key={r.id} node={r} depth={0} openDepth={openDepth} meId={meId} />)}
    </ul>
  );
}

/** "Interns n/5" badge for a manager, from the caller's own tree. */
export function InternCapacity() {
  const q = useTree();
  const n = q.data?.roots[0]?.internCount;
  if (n === undefined) return null;
  return <Badge tone={n >= MAX_INTERNS_PER_MANAGER ? 'red' : 'green'}>Interns {n}/{MAX_INTERNS_PER_MANAGER}</Badge>;
}
