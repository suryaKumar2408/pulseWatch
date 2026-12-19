import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BRAND } from './brand.js';

const sourceDirectory = path.resolve(process.cwd(), 'src');
const themePath = path.resolve(process.cwd(), 'src/styles/dh-theme.css');
const legacyNames = [
  ['Pulse', 'Watch'].join(''),
  ['pulse', 'Watch'].join(''),
  ['pulse', 'watch'].join(''),
  ['Pulse', 'Watch'].join(' '),
  ['api', 'Monitoring'].join(''),
];
const legacyNamePattern = new RegExp(
  legacyNames.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'),
  'g',
);
const legacyUnauthorizedEvent = `${legacyNames[2]}:unauthorized`;
const allowedLegacyEvents = new Map([
  ['lib/api.js', [legacyUnauthorizedEvent]],
  ['lib/api.test.js', [legacyUnauthorizedEvent]],
  ['context/AuthContext.test.jsx', [legacyUnauthorizedEvent]],
  ['context/AuthRouting.test.jsx', [legacyUnauthorizedEvent]],
]);

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(entryPath);
    return entry.isFile() && /\.(js|jsx|css|svg)$/.test(entry.name) ? [entryPath] : [];
  });
}

function contrastRatio(foreground, background) {
  const luminance = (hex) => {
    const [red, green, blue] = [1, 3, 5]
      .map((index) => Number.parseInt(hex.slice(index, index + 2), 16) / 255)
      .map((channel) => (
        channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
      ));
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const first = luminance(foreground);
  const second = luminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

describe('brand configuration', () => {
  it('exports the Downhint brand details', () => {
    expect(BRAND).toEqual({
      name: 'Downhint',
      tagline: "Know when it's down.",
      domain: 'downhint.live',
    });
  });

  it('keeps retired product names out of frontend source except documented contracts', () => {
    const occurrences = sourceFiles(sourceDirectory).flatMap((file) => {
      const relativePath = path.relative(sourceDirectory, file).replace(/\\/g, '/');
      const source = allowedLegacyEvents.get(relativePath)
        ?.reduce((content, allowedEvent) => content.replaceAll(allowedEvent, ''), readFileSync(file, 'utf8'))
        ?? readFileSync(file, 'utf8');
      return [...source.matchAll(legacyNamePattern)].map((match) => `${relativePath}: ${match[0]}`);
    });

    expect(occurrences).toEqual([]);
  });

  it('rejects emoji characters in frontend source', () => {
    const emojiPattern = /\p{Extended_Pictographic}/u;
    const occurrences = sourceFiles(sourceDirectory).flatMap((file) => {
      const relativePath = path.relative(sourceDirectory, file).replace(/\\/g, '/');
      return [...readFileSync(file, 'utf8').matchAll(new RegExp(emojiPattern, 'gu'))]
        .map((match) => `${relativePath}: ${match[0]}`);
    });

    expect(occurrences).toEqual([]);
  });

  it('keeps text and button color pairs at WCAG AA contrast in each palette', () => {
    const stylesheet = readFileSync(themePath, 'utf8');

    for (const palette of ['ocean', 'cocoa', 'forest']) {
      const paletteBlock = stylesheet.match(
        new RegExp(`\\.dh\\[data-dh-palette="${palette}"\\]\\s*\\{([^}]+)\\}`),
      )?.[1];
      expect(paletteBlock, `${palette} palette`).toBeTruthy();

      const color = (token) => paletteBlock.match(new RegExp(`${token}:\\s*(#[\\da-fA-F]{6})`))?.[1];
      const ink = color('--dh-ink');
      const surface = color('--dh-surface');
      const surface2 = color('--dh-surface-2');
      const accent = color('--dh-accent');
      const accentText = color('--dh-accent-text');
      const onAccent = color('--dh-on-accent');

      for (const background of [surface, surface2]) {
        expect(contrastRatio(ink, background), `${palette} ink on ${background}`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(accentText, background), `${palette} accent text on ${background}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(onAccent, accent), `${palette} accent button`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
