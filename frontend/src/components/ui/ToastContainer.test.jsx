import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import ToastContainer from './ToastContainer.jsx';
import { ToastProvider } from '../../context/ToastContext.jsx';
import { useToast } from '../../hooks/useToast.js';

function ToastHarness() {
  const { toast } = useToast();
  return (
    <button type="button" onClick={() => toast.success('Client saved.')}>
      Show toast
    </button>
  );
}

describe('ToastContainer in the dh shell', () => {
  afterEach(() => cleanup());

  it('renders the existing toast with dh classes and an aria-live region', () => {
    const { container } = render(
      <ToastProvider>
        <ToastHarness />
        <ToastContainer />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Show toast' }));

    expect(screen.getByText('Client saved.')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Notifications' })).toHaveAttribute('aria-live', 'polite');
    expect(container.querySelectorAll('.dh-toast-item')).toHaveLength(1);
    expect(container.querySelector('.dh-toast-item .dh-toast__icon')).not.toBeNull();
  });
});
