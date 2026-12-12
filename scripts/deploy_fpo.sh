#!/usr/bin/env bash
# Builds the game and publishes it to https://ameborsa.com/fpo/ and https://fpo.ameborsa.com
# (Lightsail server shared with AMENIUM). The build uses a relative base, so one copy serves both addresses.
#
#   FPO_SSH_KEY="/c/projects/test project/LightsailDefaultKey-eu-central-1.pem" bash scripts/deploy_fpo.sh
#
# - Static files go to /srv/fpo on the server; Caddy serves them with automatic HTTPS.
# - The Caddy block for fpo.ameborsa.com is added once (Caddyfile backed up first); the AMENIUM block is not touched.
# - ameborsa.com/fpo/ needs no DNS change. fpo.ameborsa.com needs an A record fpo -> 18.158.68.178 in the
#   zone that ameborsa.com is delegated to (ns-8.awsdns-01.com, ...), otherwise Caddy cannot get its certificate.
# - The SSH key never goes into git. Without FPO_SSH_KEY the script stops.
set -euo pipefail
HOST="ubuntu@18.158.68.178"
KEY="${FPO_SSH_KEY:?set FPO_SSH_KEY to the Lightsail .pem path}"
SSH=(ssh -i "$KEY" -o BatchMode=yes -o ConnectTimeout=20 "$HOST")
cd "$(dirname "$0")/.."

npm run build

echo "Uploading dist/ ..."
"${SSH[@]}" 'sudo mkdir -p /srv/fpo.new && sudo chown ubuntu:ubuntu /srv/fpo.new && rm -rf /srv/fpo.new/*'
tar -C dist -czf - . | "${SSH[@]}" 'tar -C /srv/fpo.new -xzf -'
# swap in one step so visitors never see a half-uploaded game
"${SSH[@]}" 'sudo rm -rf /srv/fpo.old; if [ -d /srv/fpo ]; then sudo mv /srv/fpo /srv/fpo.old; fi; sudo mv /srv/fpo.new /srv/fpo; sudo rm -rf /srv/fpo.old'

"${SSH[@]}" 'bash -s' <<'REMOTE'
set -euo pipefail
CF=/etc/caddy/Caddyfile
# ameborsa.com/fpo/ : a path block inside the existing ameborsa.com site, before its AMENIUM proxy
if ! grep -q 'handle_path /fpo/\*' "$CF"; then
  sudo cp "$CF" "$CF.bak-$(date +%Y%m%d-%H%M%S)"
  sudo awk '
    { print }
    /^ameborsa\.com, www\.ameborsa\.com \{/ && !done {
      print "\tredir /fpo /fpo/"
      print "\thandle_path /fpo/* {"
      print "\t\troot * /srv/fpo"
      print "\t\tencode zstd gzip"
      print "\t\theader /assets/* Cache-Control \"public, max-age=86400\""
      print "\t\t@manifest path *.webmanifest"
      print "\t\theader @manifest Content-Type \"application/manifest+json\""
      print "\t\tfile_server"
      print "\t}"
      done = 1
    }' "$CF" | sudo tee "$CF.new" >/dev/null
  if sudo caddy validate --config "$CF.new" --adapter caddyfile; then
    sudo mv "$CF.new" "$CF"
    sudo systemctl reload caddy
    echo "Caddy: ameborsa.com/fpo/ added and reloaded."
  else
    sudo rm -f "$CF.new"
    echo "Caddy: new config invalid, nothing changed." >&2
    exit 1
  fi
fi
if ! grep -q '^fpo.ameborsa.com' "$CF"; then
  sudo cp "$CF" "$CF.bak-$(date +%Y%m%d-%H%M%S)"
  sudo tee -a "$CF" >/dev/null <<'CADDY'

fpo.ameborsa.com {
	root * /srv/fpo
	encode zstd gzip
	header /assets/* Cache-Control "public, max-age=86400"
	header /index.html Cache-Control "no-cache"
	@manifest path *.webmanifest
	header @manifest Content-Type "application/manifest+json"
	file_server
}
CADDY
  sudo caddy validate --config "$CF" --adapter caddyfile
  sudo systemctl reload caddy
  echo "Caddy block for fpo.ameborsa.com added and reloaded."
else
  echo "Caddy block already present."
fi
REMOTE
echo "Done: https://fpo.ameborsa.com"
