#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"
backup_dir="${BACKUP_DIR:-$repo_root/backups}"
timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
backup_file="$backup_dir/pulsewatch-$timestamp.dump"
temporary_file="$backup_file.tmp"

umask 077
mkdir -p "$backup_dir"
trap 'rm -f -- "$temporary_file"' EXIT

docker compose exec -T postgres sh -c \
  'exec pg_dump --format=custom --no-owner --no-acl -U "$POSTGRES_USER" "$POSTGRES_DB"' \
  > "$temporary_file"

mv -- "$temporary_file" "$backup_file"
chmod 600 "$backup_file"
trap - EXIT
printf 'Database backup written to %s\n' "$backup_file"
