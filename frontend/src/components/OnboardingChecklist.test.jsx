import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../lib/api';
import OnboardingChecklist from './OnboardingChecklist';

vi.mock('../lib/api', () => ({
  default: { get: vi.fn() },
}));

describe('OnboardingChecklist', () => {
  afterEach(cleanup);

  beforeEach(() => {
    localStorage.clear();
    api.get.mockResolvedValue({
      data: {
        data: {
          workspaceId: 'workspace-a',
          items: [
            { id: 'add-client', label: 'Add a client', completed: true },
            { id: 'add-monitor', label: 'Add a monitor', completed: false },
          ],
        },
      },
    });
  });

  it('renders actual completion state and can be dismissed across visits', async () => {
    const renderChecklist = () => render(
      <MemoryRouter>
        <OnboardingChecklist />
      </MemoryRouter>,
    );
    const firstRender = renderChecklist();

    expect(await screen.findByText('Add a client')).toBeInTheDocument();
    expect(screen.getByText('Add a client').closest('li')).toHaveAttribute('data-completed', 'true');
    expect(screen.getByText('Add a monitor').closest('li')).toHaveAttribute('data-completed', 'false');

    fireEvent.click(screen.getByRole('button', { name: /dismiss onboarding checklist/i }));
    expect(screen.queryByRole('region', { name: /getting started/i })).not.toBeInTheDocument();
    firstRender.unmount();

    renderChecklist();
    expect(screen.queryByRole('region', { name: /getting started/i })).not.toBeInTheDocument();
  });
});
