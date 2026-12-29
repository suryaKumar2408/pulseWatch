import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

const preferences = vi.hoisted(() => ({ reducedMotion: false }));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({ user: null, loading: false, isLoading: false }),
}));

vi.mock('../components/dh/hooks.js', () => ({
  usePrefersReducedMotion: () => preferences.reducedMotion,
  useIsCoarsePointer: () => false,
  useInView: () => true,
}));

import LandingPage from './LandingPage.jsx';

function renderLanding() {
  return render(
    <MemoryRouter>
      <LandingPage />
    </MemoryRouter>,
  );
}

describe('landing page', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    preferences.reducedMotion = false;
  });

  it('renders the requested sections and headings', () => {
    renderLanding();

    expect(screen.getByRole('heading', { level: 1, name: 'Know before your client calls.' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: "Quiet when all is well. Loud when it isn't." })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /everything you need/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'What your client sees.' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'One price. Every client.' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /questions/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Hear it from Downhint, not from your client.' })).toBeInTheDocument();
  });

  it('hides Login links and points calls to action at the app hostname', () => {
    renderLanding();

    expect(screen.queryByRole('link', { name: 'Log in' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start free' })).toHaveAttribute('href', 'https://app.downhint.tech');
    const signupLinks = screen.getAllByRole('link', { name: 'Add your first client' });
    expect(signupLinks).toHaveLength(2);
    signupLinks.forEach((link) => expect(link).toHaveAttribute('href', 'https://app.downhint.tech'));
    expect(screen.getByRole('link', { name: 'Get early access' }))
      .toHaveAttribute('href', 'https://app.downhint.tech');
    expect(screen.getByText('Free during early access')).toBeInTheDocument();
    expect(screen.getByText("₹499/month later. We'll tell you before anything is charged.")).toBeInTheDocument();
    expect(screen.getByText('Up to 100 monitors per workspace.')).toBeInTheDocument();
    expect(screen.getByText('SSL certificate checks')).toBeInTheDocument();
    expect(screen.getByText('Email, Slack and webhook alerts')).toBeInTheDocument();
    expect(screen.queryByText(/Certificates, coming soon/i)).not.toBeInTheDocument();
  });

  it('exposes FAQ answers through keyboard-focusable accordion buttons', () => {
    renderLanding();

    const question = screen.getByRole('button', { name: "Will it slow down my clients' sites?" });
    expect(question.tagName).toBe('BUTTON');
    expect(question).toHaveAttribute('aria-expanded', 'false');
    question.focus();
    fireEvent.click(question);

    expect(question).toHaveAttribute('aria-expanded', 'true');
    expect(question).toHaveAttribute('aria-controls');
    expect(document.getElementById(question.getAttribute('aria-controls'))).toBeVisible();
  });

  it('renders all three story beats statically when reduced motion is preferred', () => {
    preferences.reducedMotion = true;
    renderLanding();

    const story = screen.getByRole('region', { name: /story/i });
    expect(story).toHaveAttribute('data-story-layout', 'static');
    expect(story.querySelectorAll('.dh-story__beat')).toHaveLength(3);
  });

  it('renders the original story clients, three headings, and incident text', () => {
    renderLanding();
    const story = screen.getByRole('region', { name: /story/i });

    expect(within(story).getAllByRole('listitem').map((item) => (
      item.querySelector('.dh-client-pond > span').textContent
    ))).toEqual([
      'Patel Dental',
      'Northstar Studio',
      'Juniper Market',
      'Goodwell Clinic',
      'Morrow Design',
      'Fieldnote Goods',
      'Brightline Legal',
      'Common Table',
      'Cedar House',
    ]);
    expect([
      ...within(story).getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent),
      within(story).getByText('Incident alert').textContent,
    ]).toEqual([
      'Nine clients. Nine calm ponds.',
      'Then one of them goes dark.',
      'Incident alert',
    ]);
    expect(within(story).getByText(
      'Downhint: Patel Dental is down. The server did not answer within 10 seconds. Likely cause: hosting or DNS. First step: open your hosting panel and check the server status.',
    )).toBeInTheDocument();
  });

  it('updates the story data step through intersection observations', () => {
    const observers = [];
    class MockIntersectionObserver {
      constructor(callback, options) {
        this.callback = callback;
        this.options = options;
        this.disconnect = vi.fn();
        observers.push(this);
      }

      observe = vi.fn();
    }
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    renderLanding();

    const story = screen.getByRole('region', { name: /story/i });
    expect(observers).toHaveLength(3);
    observers[1].callback([{ isIntersecting: true }]);
    expect(story).toHaveAttribute('data-step', '2');
  });

  it('contains no emoji and gives the hero exactly one italic accent', () => {
    const { container } = renderLanding();
    const heading = screen.getByRole('heading', { level: 1 });

    expect(heading.querySelectorAll('em')).toHaveLength(1);
    expect(container.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it('shows the landing content immediately with only the monitor in the hero visual', async () => {
    const { container } = renderLanding();

    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Add your first client' })).toHaveLength(2);
    expect(container.querySelector('.dh-preloader')).toBeNull();
    expect(container.querySelector('.dh-hero-visual').children).toHaveLength(1);
    expect(container.querySelector('.dh-hero-visual .dh-monitor-card')).toBeInTheDocument();

    await act(async () => new Promise((resolve) => window.setTimeout(resolve, 100)));
    expect(container.querySelector('#hero-title')).toBeInTheDocument();
  });
});
