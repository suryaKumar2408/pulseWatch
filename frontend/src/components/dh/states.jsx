import { Button } from './primitives.jsx';
import './states.css';

export function LoadingBlock({ label = 'Loading', blocks = 3 }) {
  return (
    <div className="dh-loading" role="status" aria-label={label}>
      {Array.from({ length: blocks }).map((_, index) => (
        <span key={index} className="dh-loading__block" aria-hidden="true" />
      ))}
    </div>
  );
}

export function EmptyState({ title, message, actionLabel, onAction }) {
  return (
    <div className="dh-empty-state">
      <h2>{title}</h2>
      <p>{message}</p>
      {actionLabel && onAction && (
        <Button type="button" onClick={onAction}>
          {actionLabel}
        </Button>
      )}
    </div>
  );
}

export function ErrorState({ title, message, onRetry }) {
  return (
    <div className="dh-error-state" role="alert">
      <h2>{title}</h2>
      <p>{message}</p>
      {onRetry && (
        <Button type="button" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}
