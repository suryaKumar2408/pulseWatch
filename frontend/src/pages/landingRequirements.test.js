import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BRAND } from '../config/brand.js';
import { LANDING_CONTENT } from '../content/landing.js';

const sourceRoot = path.resolve(process.cwd(), 'src');
const landingFiles = [
  path.join(sourceRoot, 'pages', 'LandingPage.jsx'),
  path.join(sourceRoot, 'pages', 'LandingPage.css'),
  path.join(sourceRoot, 'pages', 'routeTransitions.js'),
  path.join(sourceRoot, 'content', 'landing.js'),
  ...readdirSync(path.join(sourceRoot, 'pages'))
    .filter((name) => /^Landing[^.]*\.(jsx|js|css)$/.test(name) && !name.endsWith('.test.jsx'))
    .map((name) => path.join(sourceRoot, 'pages', name)),
  ...readdirSync(path.join(sourceRoot, 'components', 'water'))
    .filter((name) => /\.(jsx|js|css)$/.test(name) && !name.endsWith('.test.jsx') && !name.endsWith('.test.js'))
    .map((name) => path.join(sourceRoot, 'components', 'water', name)),
  ...readdirSync(path.join(sourceRoot, 'styles'))
    .filter((name) => /^dh-.*\.css$/.test(name))
    .map((name) => path.join(sourceRoot, 'styles', name)),
];

describe('landing requirements', () => {
  it('does not import graphics or smooth-scroll packages or contain removed scene terms', () => {
    const violations = landingFiles.flatMap((file) => {
      const source = readFileSync(file, 'utf8');
      const relativePath = path.relative(sourceRoot, file);
      return /(?:from\s*|import\s*\()\s*['"](?:three|@react-three\/[^'"]+|lenis)(?:\/[^'"]*)?['"]|droplet|torus|orbit/i.test(source)
        ? [relativePath]
        : [];
    });

    expect(violations).toEqual([]);
  });

  it('preserves the story clients, three card headings, and incident text', () => {
    expect(LANDING_CONTENT.story.clients).toEqual([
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
      LANDING_CONTENT.story.calmTitle,
      LANDING_CONTENT.story.downTitle,
      LANDING_CONTENT.story.alertLabel,
    ]).toEqual([
      'Nine clients. Nine calm ponds.',
      'Then one of them goes dark.',
      'Incident alert',
    ]);
    expect(LANDING_CONTENT.story.alert).toBe(
      `${BRAND.name}: Patel Dental is down. The server did not answer within 10 seconds. Likely cause: hosting or DNS. First step: open your hosting panel and check the server status.`,
    );
  });
});
