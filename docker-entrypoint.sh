#!/bin/sh
set -e

cd /pb

# Started as root (the default): make sure the data folder belongs to the
# `pocketbase` user, then run everything below as that user. Volumes created
# by older images, which ran as root, are fixed up here once.
# Start the container with `user:` to skip this and run as that user.
if [ "$(id -u)" = "0" ]; then
  for path in /pb/pb_data /pb/pb_data/data.db; do
    if [ -e "$path" ] && [ "$(stat -c %u "$path")" != "1000" ]; then
      echo "Giving the pocketbase user (uid 1000) ownership of /pb/pb_data..."
      chown -R 1000:1000 /pb/pb_data
      break
    fi
  done
  exec su-exec pocketbase "$0" "$@"
fi

# Flags every pocketbase command needs. Extra container arguments ("$@")
# go to `serve` only.
flags="--dir=/pb/pb_data --migrationsDir=/pb/pb_migrations --hooksDir=/pb/pb_hooks"

# Optional: encrypt stored secrets (SMTP and S3 passwords, OAuth client
# secrets) with a 32-character key. Keep the key: without it the server
# can't read those settings.
if [ -n "${PB_ENCRYPTION_KEY:-}" ]; then
  flags="$flags --encryptionEnv=PB_ENCRYPTION_KEY"
fi

echo "Applying database migrations..."
# shellcheck disable=SC2086 # $flags is split on purpose.
if ! ./pocketbase migrate up $flags; then
  echo "ERROR: migrations failed — refusing to start." >&2
  exit 1
fi
echo "Migrations complete."

# Optional: non-interactive bootstrap (CI / automation only).
# If unset, PocketBase prints a one-time installer URL in the logs on first boot.
if [ -n "${PB_SUPERUSER_EMAIL:-}" ] && [ -n "${PB_SUPERUSER_PASSWORD:-}" ]; then
  # shellcheck disable=SC2086
  ./pocketbase superuser upsert "$PB_SUPERUSER_EMAIL" "$PB_SUPERUSER_PASSWORD" $flags
fi

echo ""
echo "Fresh install? Look for a line starting with '(!) Launch the URL' in the logs,"
echo "then open it with 0.0.0.0 replaced by localhost:"
echo "  docker compose logs | grep 'Launch the URL' -A1"
echo ""

# shellcheck disable=SC2086
exec ./pocketbase serve --http=0.0.0.0:8090 --publicDir=/pb/pb_public $flags "$@"
