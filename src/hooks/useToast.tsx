import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { CheckCircle2, Info, TriangleAlert, X } from 'lucide-react';
type ToastKind = 'success' | 'error' | 'info';
interface ToastItem {
  id: number;
  message: string;
  kind: ToastKind;
}
interface ToastContextValue {
  notify: (message: string, kind?: ToastKind) => void;
}
const ToastContext = createContext<ToastContextValue | null>(null);
let toastCounter = 0;
export function ToastProvider({
  children
}: {
  children: ReactNode;
}) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const dismiss = useCallback((id: number) => {
    setToasts(current => current.filter(toast => toast.id !== id));
  }, []);
  const notify = useCallback((message: string, kind: ToastKind = 'success') => {
    toastCounter += 1;
    const id = toastCounter;
    setToasts(current => [...current.slice(-2), {
      id,
      message,
      kind
    }]);
    window.setTimeout(() => dismiss(id), kind === 'error' ? 8000 : 4500);
  }, [dismiss]);
  return <ToastContext.Provider value={{
    notify
  }}>
      {children}
      <div className="toast-stack" role="status" aria-live="polite" aria-atomic="false">
        {toasts.map(toast => <div key={toast.id} className={`toast toast-${toast.kind}`}>
            {toast.kind === 'success' ? <CheckCircle2 size={18} aria-hidden="true" /> : toast.kind === 'error' ? <TriangleAlert size={18} aria-hidden="true" /> : <Info size={18} aria-hidden="true" />}
            <span>{toast.message}</span>
            <button type="button" className="icon-button icon-button-small" aria-label="Dismiss notice" onClick={() => dismiss(toast.id)}>
            
              <X size={14} />
            </button>
          </div>)}
      </div>
    </ToastContext.Provider>;
}
export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast must be used inside ToastProvider.");
  return context;
}