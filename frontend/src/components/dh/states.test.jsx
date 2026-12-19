import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmptyState, ErrorState, LoadingBlock } from './states.jsx';

describe('shared dh states', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders the skeleton blocks with a status role and label', () => {
    const { container } = render(<LoadingBlock label="Loading clients" blocks={3} />);

    expect(screen.getByRole('status', { name: 'Loading clients' })).toBeInTheDocument();
    expect(container.querySelectorAll('.dh-loading__block')).toHaveLength(3);
  });

  it('renders an empty state with one action that runs its handler', () => {
    const onAction = vi.fn();
    render(
      <EmptyState
        title="No clients yet."
        message="Add your first client to start monitoring their sites."
        actionLabel="Add client"
        onAction={onAction}
      />,
    );

    expect(screen.getByRole('heading', { name: 'No clients yet.' })).toBeInTheDocument();
    expect(screen.getByText('Add your first client to start monitoring their sites.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add client' }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('renders an error state whose Try again button re-runs the fetch handler', () => {
    const onRetry = vi.fn();
    render(
      <ErrorState
        title="We couldn't load your clients."
        message="Check your connection and try again."
        onRetry={onRetry}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent("We couldn't load your clients.");
    expect(screen.getByText('Check your connection and try again.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
