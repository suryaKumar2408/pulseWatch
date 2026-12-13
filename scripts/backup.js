'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function getBackupPaths(repoRoot, backupDir, now = new Date()) {
  const resolvedBackupDir = path.resolve(repoRoot, backupDir || 'backups');
  const timestamp = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const backupFile = path.join(resolvedBackupDir, `pulsewatch-${timestamp}.dump`);

  return {
    backupDir: resolvedBackupDir,
    backupFile,
    temporaryFile: `${backupFile}.tmp`,
  };
}

function createDatabaseBackup() {
  const repoRoot = path.resolve(__dirname, '..');
  const paths = getBackupPaths(repoRoot, process.env.BACKUP_DIR);
  fs.mkdirSync(paths.backupDir, { recursive: true });

  const fileDescriptor = fs.openSync(paths.temporaryFile, 'wx', 0o600);
  let result;
  try {
    result = spawnSync(
      'docker',
      [
        'compose',
        'exec',
        '-T',
        'postgres',
        'sh',
        '-c',
        'exec pg_dump --format=custom --no-owner --no-acl -U "$POSTGRES_USER" "$POSTGRES_DB"',
      ],
      {
        cwd: repoRoot,
        stdio: ['ignore', fileDescriptor, 'ignore'],
        windowsHide: true,
      }
    );
  } finally {
    fs.closeSync(fileDescriptor);
  }

  if (result.error || result.status !== 0) {
    fs.unlinkSync(paths.temporaryFile);
    const status = result.status === null ? 'unknown' : result.status;
    throw new Error(`Database backup failed (Docker Compose exit code: ${status}).`);
  }

  fs.renameSync(paths.temporaryFile, paths.backupFile);
  fs.chmodSync(paths.backupFile, 0o600);
  process.stdout.write(`Database backup written to ${paths.backupFile}\n`);
}

if (require.main === module) {
  try {
    createDatabaseBackup();
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { getBackupPaths };
