import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../lib/api';
import FeedbackButton from './FeedbackButton';

vi.mock('../lib/api', () => ({
  default: { post: vi.fn() },
}));

describe('FeedbackButton', () => {
  afterEach(cleanup);

  beforeEach(() => {
    api.post.mockResolvedValue({ data: { data: { id: 'feedback-1' } } });
  });

  it('opens the feedback form and submits validated feedback', async () => {
    render(<FeedbackButton />);

    fireEvent.click(screen.getByRole('button', { name: /feedback/i }));
    const input = screen.getByRole('textbox', { name: /your feedback/i });
    fireEvent.change(input, { target: { value: 'Please add a CSV export.' } });
    fireEvent.click(screen.getByRole('button', { name: /send feedback/i }));

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/api/v1/feedback', {
        message: 'Please add a CSV export.',
      });
    });
    expect(await screen.findByText(/thanks for your feedback/i)).toBeInTheDocument();
  });

  it('caps input at 1000 characters and shows server rate-limit errors', async () => {
    api.post.mockRejectedValueOnce({
      response: { data: { error: { message: 'Too many requests, please try again later' } } },
    });
    render(<FeedbackButton />);
    fireEvent.click(screen.getByRole('button', { name: /feedback/i }));
    const input = screen.getByRole('textbox', { name: /your feedback/i });

    expect(input).toHaveAttribute('maxLength', '1000');
    fireEvent.change(input, { target: { value: 'x'.repeat(1000) } });
    fireEvent.click(screen.getByRole('button', { name: /send feedback/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/too many requests/i);
  });
});
