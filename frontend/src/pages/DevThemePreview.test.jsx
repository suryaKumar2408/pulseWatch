import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DevThemePreview from './DevThemePreview.jsx';

describe('development theme preview', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    window.localStorage.clear();
  });

  it('shows all palettes and remembers the selected palette', () => {
    render(<DevThemePreview />);

    expect(screen.getAllByRole('region', { name: /palette$/i })).toHaveLength(3);

    fireEvent.change(screen.getByLabelText('Active palette'), {
      target: { value: 'forest' },
    });

    expect(document.querySelector('.dh-theme-page')).toHaveAttribute('data-dh-palette', 'forest');
    expect(window.localStorage.getItem('dh-theme-preview-palette')).toBe('forest');
  });

  it('fires a tuned ripple event from the water lab', () => {
    const onRipple = vi.fn();
    window.addEventListener('ripple', onRipple);
    render(<DevThemePreview />);

    fireEvent.change(screen.getByLabelText('Decay'), { target: { value: '4.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Fire test ripple' }));

    expect(onRipple).toHaveBeenCalledWith(expect.objectContaining({
      detail: expect.objectContaining({
        strength: 0.62,
        decay: 4.5,
        speed: 0.34,
        tone: 'accent',
      }),
    }));

    window.removeEventListener('ripple', onRipple);
  });
});
