import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const srcRoot = path.resolve(process.cwd(), 'src');
const appShellCss = readFileSync(path.join(srcRoot, 'components', 'dh', 'appShell.css'), 'utf8');
const statesCss = readFileSync(path.join(srcRoot, 'components', 'dh', 'states.css'), 'utf8');
const clientsCss = readFileSync(path.join(srcRoot, 'pages', 'Clients.css'), 'utf8');

function reducedMotionBlock(css) {
  const marker = '@media (prefers-reduced-motion: reduce)';
  const start = css.indexOf(marker);
  expect(start).toBeGreaterThanOrEqual(0);
  return css.slice(start);
}

describe('dh app shell styles', () => {
  it('loads the dh theme and fonts from the shell so token values resolve on app routes', () => {
    const layoutSource = readFileSync(path.join(srcRoot, 'components', 'Layout.jsx'), 'utf8');

    expect(layoutSource).toMatch(/import\s+['"]\.\.\/styles\/dh-theme\.css['"]/);
    expect(layoutSource).toMatch(/import\s+['"]\.\.\/styles\/dh-fonts\.css['"]/);
  });
  it('fixes the desktop navigation at 240px and caps content at 1120px with 32px padding', () => {
    expect(appShellCss).toMatch(/\.dh-app-sidebar\s*\{[^}]*width:\s*240px/s);
    expect(appShellCss).toMatch(/\.dh-app-content\s*\{[^}]*max-width:\s*1120px/s);
    expect(appShellCss).toMatch(/\.dh-app-content\s*\{[^}]*padding:\s*32px/s);
  });

  it('reduces content padding to 16px on mobile and shows the top bar only below desktop', () => {
    expect(appShellCss).toMatch(/@media \(max-width: 640px\)[\s\S]*?\.dh-app-content\s*\{[^}]*padding:\s*16px/s);
    expect(appShellCss).toMatch(/\.dh-app-topbar\s*\{[^}]*display:\s*none/s);
    expect(appShellCss).toMatch(/@media \(max-width: 1023px\)[\s\S]*?\.dh-app-topbar\s*\{[^}]*display:\s*flex/s);
  });

  it('marks the active navigation item with ink text, card surface, and a 3px accent bar', () => {
    expect(appShellCss).toMatch(/\.dh-app-nav-link\.is-active\s*\{[^}]*color:\s*var\(--dh-ink\)[^}]*background:\s*var\(--dh-surface-2\)/s);
    expect(appShellCss).toMatch(/\.dh-app-nav-link\.is-active::before\s*\{[^}]*width:\s*3px[^}]*background:\s*var\(--dh-accent\)/s);
    expect(appShellCss).toMatch(/\.dh-app-nav-link\s*\{[^}]*min-height:\s*40px/s);
  });

  it('pulses loading blocks in the border colour over 1.2s and disables the pulse for reduced motion', () => {
    expect(statesCss).toMatch(/\.dh-loading__block\s*\{[^}]*background:\s*var\(--dh-border\)[^}]*animation:\s*dh-loading-pulse 1\.2s/s);
    expect(reducedMotionBlock(statesCss)).toMatch(/\.dh-loading__block\s*\{[^}]*animation:\s*none/s);
  });

  it('keeps toasts bottom right on the card surface with a border', () => {
    expect(appShellCss).toMatch(/\.dh-toast-container\s*\{[^}]*position:\s*fixed[^}]*right:/s);
    expect(appShellCss).toMatch(/\.dh-toast-item\s*\{[^}]*background:\s*var\(--dh-surface-2\)[^}]*border:\s*1px solid var\(--dh-border\)/s);
  });
});

describe('dh clients list styles', () => {
  it('uses a 3 column grid on desktop, 2 on tablet, and 1 on mobile', () => {
    expect(clientsCss).toMatch(/\.dh-clients-grid\s*\{[^}]*grid-template-columns:\s*repeat\(3, 1fr\)/s);
    expect(clientsCss).toMatch(/@media \(max-width: 1023px\)[\s\S]*?\.dh-clients-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2, 1fr\)/s);
    expect(clientsCss).toMatch(/@media \(max-width: 640px\)[\s\S]*?\.dh-clients-grid\s*\{[^}]*grid-template-columns:\s*1fr/s);
  });

  it('fades content up once over 200ms and disables the fade for reduced motion', () => {
    expect(clientsCss).toMatch(/\.dh-clients-fade\s*\{[^}]*animation:\s*dh-clients-fade-up 200ms/s);
    expect(reducedMotionBlock(clientsCss)).toMatch(/\.dh-clients-fade\s*\{[^}]*animation:\s*none/s);
  });

  it('lifts client cards 2px on hover with an accent-text border and focus ring', () => {
    expect(clientsCss).toMatch(/\.dh-client-card:hover\s*\{[^}]*transform:\s*translateY\(-2px\)[^}]*border-color:\s*var\(--dh-accent-text\)/s);
    expect(clientsCss).toMatch(/\.dh-client-card:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--dh-accent-text\)/s);
  });

  it('transitions the status badge dot colour over 150ms', () => {
    expect(clientsCss).toMatch(/\.dh-clients \.dh-status-badge__dot\s*\{[^}]*transition:\s*background-color 150ms/s);
  });
});
