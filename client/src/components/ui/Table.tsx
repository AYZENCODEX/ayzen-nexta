import type { HTMLAttributes, ReactNode, TdHTMLAttributes, ThHTMLAttributes } from 'react';

export const Table = ({ children }: { children: ReactNode }) => (
  <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
    <table className="min-w-full divide-y divide-slate-200 text-sm">{children}</table>
  </div>
);
export const THead = ({ children }: { children: ReactNode }) => <thead className="bg-slate-50">{children}</thead>;
export const TBody = ({ children }: { children: ReactNode }) => <tbody className="divide-y divide-slate-100">{children}</tbody>;
export const Tr = (p: HTMLAttributes<HTMLTableRowElement>) => <tr {...p} />;
export const Th = ({ className = '', ...p }: ThHTMLAttributes<HTMLTableCellElement>) => (
  <th className={`px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500 ${className}`} {...p} />
);
export const Td = ({ className = '', ...p }: TdHTMLAttributes<HTMLTableCellElement>) => (
  <td className={`px-3 py-2 text-slate-800 ${className}`} {...p} />
);
