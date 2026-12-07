import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
export function PageHeader({
  title,
  subtitle,
  actions
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return <header className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle ? <p className="page-subtitle">{subtitle}</p> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>;
}
export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  size = 'md',
  className
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const handleClose = () => onClose();
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, [onClose]);
  return createPortal(<dialog ref={ref} className={`modal modal-${size} ${className ?? ''}`} aria-labelledby={titleId} onCancel={event => {
    event.preventDefault();
    onClose();
  }} onClick={event => {
    if (event.target === ref.current) onClose();
  }}>
      
      <div className="modal-panel" onClick={event => event.stopPropagation()}>
        <div className="modal-header">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close dialog">
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-footer">{footer}</div> : null}
      </div>
    </dialog>, document.body);
}
export function ProgressBar({
  value,
  tone = 'accent',
  label,
  showValue = false
}: {
  value: number;
  tone?: 'accent' | 'warning' | 'danger' | 'success';
  label?: string;
  showValue?: boolean;
}) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  return <div className={`progress ${showValue ? 'progress-with-label' : ''}`}>
      {showValue ? <div className="progress-label">
          <span>{label}</span>
          <span>{clamped.toFixed(0)} %</span>
        </div> : null}
      <div className={`progress-track tone-${tone}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(clamped)} aria-label={label ?? "Progress"}>
        
        <span className="progress-fill" style={{
        width: `${clamped}%`
      }} />
      </div>
    </div>;
}
export function Badge({
  children,
  tone = 'neutral',
  size
}: {
  children: ReactNode;
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'accent';
  size?: 'sm';
}) {
  return <span className={`badge badge-${tone} ${size === 'sm' ? 'badge-sm' : ''}`}>{children}</span>;
}
export function EmptyState({
  icon,
  title,
  text,
  action
}: {
  icon?: ReactNode;
  title: string;
  text?: string;
  action?: ReactNode;
}) {
  return <div className="empty-state">
      {icon ? <div className="empty-icon">{icon}</div> : null}
      <h3>{title}</h3>
      {text ? <p>{text}</p> : null}
      {action ? <div className="empty-action">{action}</div> : null}
    </div>;
}
export function StatCard({
  label,
  value,
  detail,
  icon,
  tone = 'default',
  footer
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  icon?: ReactNode;
  tone?: 'default' | 'positive' | 'negative' | 'accent';
  footer?: ReactNode;
}) {
  return <div className={`stat-card stat-${tone}`}>
      <div className="stat-head">
        <span>{label}</span>
        {icon ? <span className="stat-icon">{icon}</span> : null}
      </div>
      <strong className="stat-value">{value}</strong>
      {detail ? <div className="stat-detail">{detail}</div> : null}
      {footer ? <div className="stat-footer">{footer}</div> : null}
    </div>;
}
export function SectionCard({
  title,
  subtitle,
  action,
  children,
  className
}: {
  title?: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return <section className={`card ${className ?? ''}`}>
      {title || action ? <header className="card-header">
          <div>
            {title ? <h2>{title}</h2> : null}
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          {action}
        </header> : null}
      {children}
    </section>;
}
export function Field({
  label,
  htmlFor,
  children,
  hint,
  error,
  required,
  className
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
  hint?: string;
  error?: string;
  required?: boolean;
  className?: string;
}) {
  return <div className={`field ${className ?? ''}`}>
      <label htmlFor={htmlFor}>
        {label}
        {required ? <span aria-hidden="true"> *</span> : null}
      </label>
      {children}
      {error ? <p className="field-error" role="alert">{error}</p> : hint ? <p className="field-hint">{hint}</p> : null}
    </div>;
}
export function InlineEmpty({
  children
}: {
  children: ReactNode;
}) {
  return <p className="inline-empty">{children}</p>;
}
export function MoneyDelta({
  value
}: {
  value: string;
}) {
  return <span className="money-delta">{value}</span>;
}