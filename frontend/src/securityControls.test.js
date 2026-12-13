import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const sourceDirectory = path.resolve(process.cwd(), 'src');
const nginxConfig = readFileSync(path.resolve(process.cwd(), 'nginx.conf'), 'utf8');

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(entryPath);
    return entry.isFile() && /\.(js|jsx)$/.test(entry.name) ? [entryPath] : [];
  });
}

describe('frontend security controls', () => {
  it('sets a restrictive CSP and security headers for HTML and cached assets', () => {
    expect(nginxConfig.match(/add_header Content-Security-Policy/g)).toHaveLength(2);
    expect(nginxConfig).toContain("default-src 'self'");
    expect(nginxConfig).toContain("script-src 'self'");
    expect(nginxConfig).toContain("frame-ancestors 'none'");
    expect(nginxConfig).toContain('X-Content-Type-Options "nosniff"');
    expect(nginxConfig).toContain('Referrer-Policy "strict-origin-when-cross-origin"');
  });

  it('does not use HTML injection sinks in application source', () => {
    const applicationFiles = sourceFiles(sourceDirectory)
      .filter((file) => !file.endsWith('securityControls.test.js'));
    const injectionSinks = applicationFiles.flatMap((file) => {
      const source = readFileSync(file, 'utf8');
      return [...source.matchAll(/dangerouslySetInnerHTML|\.innerHTML\s*=|insertAdjacentHTML/g)]
        .map((match) => `${file}:${match.index}`);
    });

    expect(injectionSinks).toEqual([]);
  });
});
