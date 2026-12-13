'use strict';

const fs = require('fs');
const path = require('path');

function sourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(entryPath);
    return entry.isFile() && entry.name.endsWith('.js') ? [entryPath] : [];
  });
}

describe('production persistence code', () => {
  it('does not execute raw SQL through Prisma raw-query APIs', () => {
    const srcDirectory = path.join(__dirname, '..', 'src');
    const rawSqlCalls = sourceFiles(srcDirectory).flatMap((file) => {
      const source = fs.readFileSync(file, 'utf8');
      return [...source.matchAll(/\.\$(?:query|execute)Raw(?:Unsafe)?\b/g)]
        .map((match) => `${path.relative(srcDirectory, file)}:${match.index}`);
    });

    expect(rawSqlCalls).toEqual([]);
  });
});
