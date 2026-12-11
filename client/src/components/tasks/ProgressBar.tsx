import { percent } from './taskUi';

export default function ProgressBar({ done, target, tone = 'indigo' }: { done: number; target: number; tone?: 'indigo' | 'green' | 'red' }) {
  const pct = percent(done, target);
  const bar = tone === 'green' ? 'bg-green-500' : tone === 'red' ? 'bg-red-500' : 'bg-indigo-600';
  return (
    <div className="flex items-center gap-2">
      <div
        className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200" role="progressbar"
        aria-valuenow={done} aria-valuemin={0} aria-valuemax={target} aria-label={`${done} of ${target} done`}
      >
        <div className={`h-full transition-all ${bar}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="w-12 shrink-0 text-right text-xs tabular-nums text-slate-600">{done}/{target}</span>
    </div>
  );
}
