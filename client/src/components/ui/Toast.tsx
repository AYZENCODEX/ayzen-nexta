import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

type Tone = 'success' | 'error' | 'info';
type ToastItem = { id: number; tone: Tone; message: string };
type Push = (message: string, tone?: Tone) => void;

const Ctx = createContext<Push>(() => {});
export const useToast = () => useContext(Ctx);

const tones: Record<Tone, string> = {
  success: 'bg-green-600', error: 'bg-red-600', info: 'bg-slate-800',
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback<Push>((message, tone = 'info') => {
    const id = Date.now() + Math.random();
    setItems((xs) => [...xs, { id, tone, message }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 4000);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div aria-live="polite" className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2">
        {items.map((t) => (
          <div key={t.id} className={`rounded-md px-4 py-2 text-sm text-white shadow-lg ${tones[t.tone]}`}>{t.message}</div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
