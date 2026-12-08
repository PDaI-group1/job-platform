#!/bin/sh

set -eu

: "${DATABASE_URL:?DATABASE_URL is not set}"
MIGRATIONS_DIR="${MIGRATIONS_DIR:-/migrations}"

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -c \
  "CREATE TABLE IF NOT EXISTS schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())"

applied=0
for file in $(find "$MIGRATIONS_DIR" -maxdepth 1 -name '*.sql' | sort); do
  name=$(basename "$file")
  case "$name" in
    *[!A-Za-z0-9_.-]*) echo "refusing unexpected file name: $name" >&2; exit 1 ;;
  esac
  done_already=$(psql "$DATABASE_URL" -tA -c "SELECT 1 FROM schema_migrations WHERE filename = '$name'")
  if [ "$done_already" = "1" ]; then
    echo "skip   $name (already applied)"
    continue
  fi
  echo "apply  $name"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$file"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -c "INSERT INTO schema_migrations (filename) VALUES ('$name')"
  applied=$((applied + 1))
done

echo "done: $applied new migration(s)"
