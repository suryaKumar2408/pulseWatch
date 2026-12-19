import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useToast } from '../../hooks/useToast';

export default function ToastContainer() {
  const { toasts, removeToast } = useToast();

  if (!toasts || toasts.length === 0) return null;

  return (
    <div className="dh-toast-container" role="region" aria-label="Notifications" aria-live="polite">
      {toasts.map((item) => {
        const isSuccess = item.type === 'success';
        const isError = item.type === 'error';

        return (
          <div
            key={item.id}
            className={`dh-toast-item dh-toast-item--${item.type}`}
            role={isError ? 'alert' : 'status'}
          >
            <span className="dh-toast__icon" aria-hidden="true">
              {isSuccess && <CheckCircle2 size={16} strokeWidth={1.5} />}
              {isError && <AlertCircle size={16} strokeWidth={1.5} />}
              {!isSuccess && !isError && <Info size={16} strokeWidth={1.5} />}
            </span>

            <div className="dh-toast__content">
              {item.title && <div className="dh-toast__title">{item.title}</div>}
              {item.message && <div className="dh-toast__message">{item.message}</div>}
            </div>

            <button
              type="button"
              className="dh-toast__close"
              onClick={() => removeToast(item.id)}
              aria-label="Dismiss notification"
            >
              <X size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
