import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';

const base =
  'w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:bg-slate-100';

function Field({ label, error, children }: { label?: string; error?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      {label && <span className="text-sm font-medium text-slate-700">{label}</span>}
      {children}
      {error && <span role="alert" className="block text-xs text-red-600">{error}</span>}
    </label>
  );
}

type Common = { label?: string; error?: string };

export function Input({ label, error, className = '', ...rest }: InputHTMLAttributes<HTMLInputElement> & Common) {
  return <Field label={label} error={error}><input className={`${base} ${className}`} aria-invalid={!!error} {...rest} /></Field>;
}

export function Select({ label, error, className = '', children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & Common) {
  return <Field label={label} error={error}><select className={`${base} ${className}`} {...rest}>{children}</select></Field>;
}

export function Textarea({ label, error, className = '', ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & Common) {
  return <Field label={label} error={error}><textarea rows={4} className={`${base} ${className}`} {...rest} /></Field>;
}
