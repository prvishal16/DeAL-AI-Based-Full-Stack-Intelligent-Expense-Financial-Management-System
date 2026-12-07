import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import type { ISODate, TransactionType } from '../types';
import { Modal } from './ui';
import { TransactionForm } from './TransactionForm';
interface QuickAddOptions {
  type?: TransactionType;
  date?: ISODate;
}
interface QuickAddContextValue {
  open: (options?: QuickAddOptions) => void;
  close: () => void;
}
const QuickAddContext = createContext<QuickAddContextValue | null>(null);
export function QuickAddProvider({
  children
}: {
  children: ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [options, setOptions] = useState<QuickAddOptions>({});
  const [formKey, setFormKey] = useState(0);
  const value = useMemo<QuickAddContextValue>(() => ({
    open: nextOptions => {
      setOptions(nextOptions ?? {});
      setFormKey(current => current + 1);
      setIsOpen(true);
    },
    close: () => setIsOpen(false)
  }), []);
  return <QuickAddContext.Provider value={value}>
      {children}
      <Modal open={isOpen} onClose={() => setIsOpen(false)} title="New transaction" size="lg">
        <TransactionForm key={formKey} presetType={options.type ?? 'expense'} presetDate={options.date} onCancel={() => setIsOpen(false)} onSaved={() => setIsOpen(false)} />
        
      </Modal>
    </QuickAddContext.Provider>;
}
export function useQuickAdd(): QuickAddContextValue {
  const value = useContext(QuickAddContext);
  if (!value) throw new Error("useQuickAdd must be used inside QuickAddProvider.");
  return value;
}