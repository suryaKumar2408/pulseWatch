'use strict';

const path = require('node:path');
const { getBackupPaths } = require('../../scripts/backup');

describe('database backup paths', () => {
  it('resolves a configured relative directory from the repository root', () => {
    const repositoryRoot = path.resolve('repository');
    const paths = getBackupPaths(
      repositoryRoot,
      'custom-backups',
      new Date('2026-12-13T15:00:00.000Z')
    );

    expect(paths.backupDir).toBe(path.join(repositoryRoot, 'custom-backups'));
    expect(paths.backupFile).toBe(
      path.join(repositoryRoot, 'custom-backups', 'pulsewatch-20261213T150000Z.dump')
    );
    expect(paths.temporaryFile).toBe(`${paths.backupFile}.tmp`);
  });
});
