#!/usr/bin/env bash
# Build locally and ship to the server:
#   DEPLOY_HOST=ubuntu@<static-ip> deploy/deploy.sh
set -euo pipefail

: "${DEPLOY_HOST:?Set DEPLOY_HOST, e.g. ubuntu@203.0.113.10}"
SITE_DOMAIN="${SITE_DOMAIN:-fretboard.andretrindade.com}"
root="$(cd "$(dirname "$0")/.." && pwd)"
remote=/srv/awesome-fretboard
ssh_cmd=(ssh)
[ -n "${DEPLOY_SSH_KEY:-}" ] && ssh_cmd+=(-i "$DEPLOY_SSH_KEY")
rsync_ssh="ssh${DEPLOY_SSH_KEY:+ -i $DEPLOY_SSH_KEY}"

soundfont="$root/api/assets/Realistic_Soundfont_V2_Libre_V1.sf2"
if [ ! -f "$soundfont" ] || [ "$(wc -c < "$soundfont")" -lt 1000000 ]; then
  echo "The Realistic SoundFont is missing or is a Git LFS pointer; run 'git lfs pull' first." >&2
  exit 1
fi

(cd "$root/web" && NEXT_PUBLIC_AUDIO_API_URL="https://$SITE_DOMAIN/v1" npm run build)
(cd "$root/api" && rm -rf dist && npm run build)

rsync -az --delete -e "$rsync_ssh" "$root/web/out/" "$DEPLOY_HOST:$remote/web/"
rsync -az --delete -e "$rsync_ssh" \
  --exclude='/assets/Realistic_Soundfont_V2_Libre_V1_(16bit)Sub2GiB.sf2.7z' \
  --include='/dist/***' --include='/assets/***' \
  --include='/package.json' --include='/package-lock.json' \
  --exclude='/node_modules/' --exclude='*' \
  "$root/api/" "$DEPLOY_HOST:$remote/api/"
rsync -az -e "$rsync_ssh" "$root/deploy/Caddyfile" "$DEPLOY_HOST:$remote/Caddyfile"

"${ssh_cmd[@]}" "$DEPLOY_HOST" "set -e
  cd $remote/api && npm ci --omit=dev --no-audit --no-fund
  sudo /usr/bin/install -m 644 $remote/Caddyfile /etc/caddy/Caddyfile
  sudo /usr/bin/systemctl restart awesome-fretboard-api
  sudo /usr/bin/systemctl reload caddy"

for attempt in $(seq 1 30); do
  if curl -fsS "https://$SITE_DOMAIN/v1/health" >/dev/null 2>&1; then
    echo "Deployed https://$SITE_DOMAIN"
    exit 0
  fi
  sleep 2
done
echo "Deployed, but https://$SITE_DOMAIN/v1/health is not responding yet." >&2
exit 1
