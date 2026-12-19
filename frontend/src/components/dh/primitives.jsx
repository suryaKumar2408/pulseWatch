import { forwardRef } from 'react';
import { BRAND } from '../../config/brand.js';

export function Button({
  as: Component = 'button',
  variant = 'primary',
  className = '',
  children,
  ...props
}) {
  return (
    <Component className={`dh-button dh-button--${variant}${className ? ` ${className}` : ''}`} {...props}>
      {children}
    </Component>
  );
}

export const Card = forwardRef(function Card({ className = '', children, ...props }, ref) {
  return (
    <div ref={ref} className={`dh-card${className ? ` ${className}` : ''}`} {...props}>
      {children}
    </div>
  );
});

export function Badge({ className = '', children, ...props }) {
  return (
    <span className={`dh-badge${className ? ` ${className}` : ''}`} {...props}>
      {children}
    </span>
  );
}

const STATUS_LABELS = {
  up: 'Up',
  degraded: 'Degraded',
  down: 'Down',
};

export function StatusBadge({ status, label }) {
  const normalizedStatus = String(status || 'down').toLowerCase();
  const statusLabel = label || STATUS_LABELS[normalizedStatus] || 'Unknown';
  const statusClass = STATUS_LABELS[normalizedStatus] ? normalizedStatus : 'unknown';

  return (
    <span className={`dh-status-badge dh-status-badge--${statusClass}`} role="status">
      <span className="dh-status-badge__dot" aria-hidden="true" />
      <span>{statusLabel}</span>
    </span>
  );
}

export function Container({ as: Component = 'div', className = '', children, ...props }) {
  return (
    <Component className={`dh-container${className ? ` ${className}` : ''}`} {...props}>
      {children}
    </Component>
  );
}

export function Section({ as: Component = 'section', className = '', children, ...props }) {
  return (
    <Component className={`dh-section${className ? ` ${className}` : ''}`} {...props}>
      {children}
    </Component>
  );
}

export function Heading({
  as: Component = 'h2',
  accentWord,
  className = '',
  children,
  ...props
}) {
  const text = typeof children === 'string' ? children : '';
  const accentIndex = accentWord ? text.indexOf(accentWord) : -1;
  const content = accentIndex < 0
    ? children
    : (
      <>
        {text.slice(0, accentIndex)}
        <em>{text.slice(accentIndex, accentIndex + accentWord.length)}</em>
        {text.slice(accentIndex + accentWord.length)}
      </>
    );

  return (
    <Component className={`dh-heading${className ? ` ${className}` : ''}`} {...props}>
      {content}
    </Component>
  );
}

export function Wordmark({ className = '' }) {
  return (
    <span className={`dh-wordmark${className ? ` ${className}` : ''}`} aria-label={BRAND.name}>
      <svg className="dh-wordmark__mark" viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <circle cx="16" cy="16" r="4" />
        <circle cx="16" cy="16" r="9" />
        <circle cx="16" cy="16" r="14" />
      </svg>
      <span className="dh-wordmark__down">down</span>
      <em className="dh-wordmark__hint">hint</em>
    </span>
  );
}
