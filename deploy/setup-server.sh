#!/usr/bin/env bash
# One-time provisioning for Ubuntu 24.04. Run on the server:
#   sudo SITE_DOMAIN=fretboard.andretrindade.com AUDIO_STORE_BUCKET=<bucket> bash setup-server.sh
set -euo pipefail

: "${SITE_DOMAIN:?Set SITE_DOMAIN}"
: "${AUDIO_STORE_BUCKET:?Set AUDIO_STORE_BUCKET}"
AWS_REGION="${AWS_REGION:-us-east-1}"
DEPLOY_USER="${DEPLOY_USER:-${SUDO_USER:-ubuntu}}"
here="$(cd "$(dirname "$0")" && pwd)"

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl gnupg rsync debian-keyring debian-archive-keyring apt-transport-https

if ! command -v node >/dev/null || ! node -e 'process.exit(+process.versions.node.split(".")[0] < 22)'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

if ! command -v caddy >/dev/null; then
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key |
    gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt \
    -o /etc/apt/sources.list.d/caddy-stable.list
  apt-get update
  apt-get install -y caddy
fi

if [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

id fretboard >/dev/null 2>&1 || useradd --system --home /nonexistent --shell /usr/sbin/nologin fretboard
install -d -o "$DEPLOY_USER" -g "$DEPLOY_USER" -m 755 /srv/awesome-fretboard /srv/awesome-fretboard/web /srv/awesome-fretboard/api
install -d -m 750 -g fretboard /etc/awesome-fretboard

if [ ! -f /etc/awesome-fretboard/api.env ]; then
  sed -e "s#^CORS_ORIGINS=.*#CORS_ORIGINS=https://${SITE_DOMAIN}#" \
    -e "s#^AUDIO_STORE_BUCKET=.*#AUDIO_STORE_BUCKET=${AUDIO_STORE_BUCKET}#" \
    -e "s#^AWS_REGION=.*#AWS_REGION=${AWS_REGION}#" \
    "$here/api.env.example" > /etc/awesome-fretboard/api.env
  chgrp fretboard /etc/awesome-fretboard/api.env
  chmod 640 /etc/awesome-fretboard/api.env
fi

install -m 644 "$here/awesome-fretboard-api.service" /etc/systemd/system/awesome-fretboard-api.service
install -m 644 "$here/Caddyfile" /etc/caddy/Caddyfile
install -d /etc/systemd/system/caddy.service.d
printf '[Service]\nEnvironment=SITE_DOMAIN=%s\n' "$SITE_DOMAIN" > /etc/systemd/system/caddy.service.d/site.conf

# Let the deploy user restart services without a password.
cat > /etc/sudoers.d/awesome-fretboard <<SUDOERS
$DEPLOY_USER ALL=(root) NOPASSWD: /usr/bin/systemctl restart awesome-fretboard-api, /usr/bin/systemctl reload caddy, /usr/bin/install -m 644 /srv/awesome-fretboard/Caddyfile /etc/caddy/Caddyfile
SUDOERS
chmod 440 /etc/sudoers.d/awesome-fretboard
visudo -cf /etc/sudoers.d/awesome-fretboard

systemctl daemon-reload
systemctl enable awesome-fretboard-api caddy
systemctl restart caddy
echo "Server ready. Run deploy/deploy.sh from your machine."
