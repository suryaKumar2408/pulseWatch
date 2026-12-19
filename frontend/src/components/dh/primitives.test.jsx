import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Heading, StatusBadge, Wordmark } from './primitives.jsx';

describe('Downhint design primitives', () => {
  it.each([
    ['up', 'Up'],
    ['degraded', 'Degraded'],
    ['down', 'Down'],
  ])('renders a text label for %s status', (status, label) => {
    render(<StatusBadge status={status} />);

    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('renders the accent word inside emphasis', () => {
    render(<Heading accentWord="uptime">Know your uptime</Heading>);

    expect(screen.getByRole('heading').querySelector('em')).toHaveTextContent('uptime');
  });

  it('renders both parts of the wordmark', () => {
    render(<Wordmark />);

    expect(screen.getByText('down')).toBeInTheDocument();
    expect(screen.getByText('hint')).toBeInTheDocument();
  });
});
