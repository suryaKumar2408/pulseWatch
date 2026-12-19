import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import DemoStatusPage from './DemoStatusPage.jsx';

describe('demo status page', () => {
  it('shows a read-only Patel Dental status fixture with 90 days of history', () => {
    render(
      <MemoryRouter>
        <DemoStatusPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: 'Patel Dental' })).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'All systems operational' })).toBeInTheDocument();
    expect(screen.getByLabelText('90-day uptime history')).toHaveAttribute('data-days', '90');
    expect(screen.getAllByRole('img', { name: /Uptime on/ })).toHaveLength(90);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
