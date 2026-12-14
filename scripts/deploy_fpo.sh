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
# - android/assetlinks.json is published at https://ameborsa.com/.well-known/assetlinks.json (Android app).
# - The SSH key never goes into git. Without FPO_SSH_KEY the script stops.
# - AI proxy (server/ai-proxy.mjs): installed to /opt/fpo-ai as the systemd service fpo-ai on 127.0.0.1:8790;
#   Caddy sends /fpo/api/ai-* and fpo.ameborsa.com/api/ai-* to it. Its key comes from FPO_AI_KEY in the
#   environment or in the local .env.local (git-ignored; also FPO_AI_PROVIDER, FPO_AI_MODEL, FPO_AI_PER_MIN,
#   FPO_AI_PER_DAY, FPO_AI_DAY_CAP) and is written to /etc/fpo-ai.env (root-only). Without a local key the
#   server keeps the one it has. The same service speaks the players' neural voices (/api/tts, Azure Speech):
#   FPO_TTS_KEY and FPO_TTS_REGION (also FPO_TTS_PER_MIN, FPO_TTS_PER_DAY, FPO_TTS_DAY_CHARS) travel the same way.
#   FPO_TTS_EDGE=1 (off by default, see server/ai-proxy.mjs) lets the free Edge voices speak without an Azure key
#   (server/edge_worker.py): edge-tts lives in the venv /opt/fpo-tts/venv, upgraded on every deploy.
set -euo pipefail
HOST="ubuntu@18.158.68.178"
KEY="${FPO_SSH_KEY:?set FPO_SSH_KEY to the Lightsail .pem path}"
SSH=(ssh -i "$KEY" -o BatchMode=yes -o ConnectTimeout=20 "$HOST")
cd "$(dirname "$0")/.."

npm run build
# the Android app, when built (scripts/build_android.sh), is offered at https://ameborsa.com/fpo/fpo.apk
if [ -f android/app-release-signed.apk ]; then cp android/app-release-signed.apk dist/fpo.apk; fi

echo "Uploading dist/ ..."
"${SSH[@]}" 'sudo mkdir -p /srv/fpo.new && sudo chown ubuntu:ubuntu /srv/fpo.new && rm -rf /srv/fpo.new/*'
tar -C dist -czf - . | "${SSH[@]}" 'tar -C /srv/fpo.new -xzf -'
# swap in one step so visitors never see a half-uploaded game
"${SSH[@]}" 'sudo rm -rf /srv/fpo.old; if [ -d /srv/fpo ]; then sudo mv /srv/fpo /srv/fpo.old; fi; sudo mv /srv/fpo.new /srv/fpo; sudo rm -rf /srv/fpo.old'

# server-side AI proxy: code, service, and (when given locally) its key
echo "Installing the AI proxy ..."
"${SSH[@]}" 'sudo mkdir -p /opt/fpo-ai && sudo chown ubuntu:ubuntu /opt/fpo-ai'
tar -C server -czf - ai-proxy.mjs aiUpstream.mjs tts.mjs edge_worker.py fpo-ai.service | "${SSH[@]}" 'tar -C /opt/fpo-ai -xzf - && sudo chown -R root:root /opt/fpo-ai && sudo chmod 755 /opt/fpo-ai && sudo chmod 644 /opt/fpo-ai/*'
if [ "${FPO_TTS_EDGE:-}" = 1 ] || { [ -f .env.local ] && grep -q '^FPO_TTS_EDGE=1' .env.local; }; then
echo "Installing the Edge voices (edge-tts) ..."
"${SSH[@]}" 'bash -s' <<'EDGE'
set -euo pipefail
if [ ! -x /opt/fpo-tts/venv/bin/pip ]; then
  sudo mkdir -p /opt/fpo-tts
  # Ubuntu's python3 needs the python3-venv package for venvs; installed only when missing
  if ! sudo python3 -m venv /opt/fpo-tts/venv >/dev/null 2>&1; then
    sudo rm -rf /opt/fpo-tts/venv
    sudo apt-get update -qq && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq python3-venv >/dev/null
    sudo python3 -m venv /opt/fpo-tts/venv
  fi
fi
sudo /opt/fpo-tts/venv/bin/pip install -q --disable-pip-version-check -U edge-tts
sudo chmod -R a+rX /opt/fpo-tts
/opt/fpo-tts/venv/bin/python -c 'import edge_tts, importlib.metadata as m; print("edge-tts", m.version("edge-tts"))'
EDGE
fi
AI_ENV=""
if [ -n "${FPO_AI_KEY:-}" ]; then
  AI_ENV="FPO_AI_KEY=${FPO_AI_KEY}"
  for v in FPO_AI_PROVIDER FPO_AI_MODEL FPO_AI_URL FPO_AI_PER_MIN FPO_AI_PER_DAY FPO_AI_DAY_CAP \
    FPO_TTS_KEY FPO_TTS_REGION FPO_TTS_EDGE FPO_TTS_PER_MIN FPO_TTS_PER_DAY FPO_TTS_DAY_CHARS; do
    if [ -n "${!v:-}" ]; then AI_ENV="${AI_ENV}"$'\n'"${v}=${!v}"; fi
  done
elif [ -f .env.local ] && grep -q '^FPO_AI_KEY=.' .env.local; then
  AI_ENV="$(grep -E '^FPO_(AI_(KEY|PROVIDER|MODEL|URL|PER_MIN|PER_DAY|DAY_CAP)|TTS_(KEY|REGION|EDGE|PER_MIN|PER_DAY|DAY_CHARS))=' .env.local | tr -d '\r')"
fi
if [ -n "$AI_ENV" ]; then
  # through stdin, so the key never appears on a command line
  printf '%s\n' "$AI_ENV" | "${SSH[@]}" 'sudo install -m 600 -o root -g root /dev/null /etc/fpo-ai.env.new && sudo tee /etc/fpo-ai.env.new >/dev/null && sudo mv /etc/fpo-ai.env.new /etc/fpo-ai.env'
  echo "AI proxy key updated on the server."
else
  echo "No FPO_AI_KEY locally: the server keeps its current key (if any)."
fi
"${SSH[@]}" 'sudo install -m 644 /opt/fpo-ai/fpo-ai.service /etc/systemd/system/fpo-ai.service && sudo systemctl daemon-reload && sudo systemctl enable --quiet fpo-ai && sudo systemctl restart fpo-ai'

# Digital Asset Links for the Android app (android/, Trusted Web Activity). Android checks
# https://ameborsa.com/.well-known/assetlinks.json; without it the app shows a browser address bar.
if [ -f android/assetlinks.json ]; then
  "${SSH[@]}" 'sudo mkdir -p /srv/fpo-wellknown/.well-known && sudo chown -R ubuntu:ubuntu /srv/fpo-wellknown'
  "${SSH[@]}" 'cat > /srv/fpo-wellknown/.well-known/assetlinks.json' < android/assetlinks.json
fi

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
# The page itself must be revalidated on every visit, otherwise phones (and the Android app) keep
# running an old build from the browser cache. Asset files have hashed names and stay cacheable.
if ! grep -q 'fpo-page-nocache' "$CF"; then
  sudo cp "$CF" "$CF.bak-$(date +%Y%m%d-%H%M%S)"
  sudo awk '
    { print }
    /^\thandle_path \/fpo\/\* \{/ && !done {
      print "\t\t@fpopage path / /index.html /manifest.webmanifest # fpo-page-nocache"
      print "\t\theader @fpopage Cache-Control \"no-cache\""
      done = 1
    }' "$CF" | sudo tee "$CF.new" >/dev/null
  if sudo caddy validate --config "$CF.new" --adapter caddyfile; then
    sudo mv "$CF.new" "$CF"
    sudo systemctl reload caddy
    echo "Caddy: no-cache for the FPO page added and reloaded."
  else
    sudo rm -f "$CF.new"
    echo "Caddy: new config invalid, nothing changed." >&2
    exit 1
  fi
fi
# ameborsa.com/.well-known/assetlinks.json : only this one file, nothing else under .well-known
if ! grep -q 'fpo-wellknown' "$CF"; then
  sudo cp "$CF" "$CF.bak-$(date +%Y%m%d-%H%M%S)"
  sudo awk '
    { print }
    /^ameborsa\.com, www\.ameborsa\.com \{/ && !done {
      print "\thandle /.well-known/assetlinks.json {"
      print "\t\troot * /srv/fpo-wellknown"
      print "\t\theader Content-Type application/json"
      print "\t\tfile_server"
      print "\t}"
      done = 1
    }' "$CF" | sudo tee "$CF.new" >/dev/null
  if sudo caddy validate --config "$CF.new" --adapter caddyfile; then
    sudo mv "$CF.new" "$CF"
    sudo systemctl reload caddy
    echo "Caddy: ameborsa.com/.well-known/assetlinks.json added and reloaded."
  else
    sudo rm -f "$CF.new"
    echo "Caddy: new config invalid, nothing changed." >&2
    exit 1
  fi
fi
# AI proxy routes (both addresses): /api/ai-chat and /api/ai-health -> 127.0.0.1:8790
if ! grep -q 'fpo-ai-proxy' "$CF"; then
  sudo cp "$CF" "$CF.bak-$(date +%Y%m%d-%H%M%S)"
  sudo awk '
    { print }
    /^\thandle_path \/fpo\/\* \{/ && !a { print "\t\treverse_proxy /api/ai-* 127.0.0.1:8790 # fpo-ai-proxy"; a = 1 }
    /^fpo\.ameborsa\.com \{/ && !b { print "\treverse_proxy /api/ai-* 127.0.0.1:8790 # fpo-ai-proxy"; b = 1 }
  ' "$CF" | sudo tee "$CF.new" >/dev/null
  if sudo caddy validate --config "$CF.new" --adapter caddyfile; then
    sudo mv "$CF.new" "$CF"
    sudo systemctl reload caddy
    echo "Caddy: AI proxy routes added and reloaded."
  else
    sudo rm -f "$CF.new"
    echo "Caddy: new config invalid, nothing changed." >&2
    exit 1
  fi
fi
# players' neural voices: /api/tts -> the same service
if ! grep -q 'fpo-tts-proxy' "$CF"; then
  sudo cp "$CF" "$CF.bak-$(date +%Y%m%d-%H%M%S)"
  sudo awk '
    { print }
    /^\thandle_path \/fpo\/\* \{/ && !a { print "\t\treverse_proxy /api/tts 127.0.0.1:8790 # fpo-tts-proxy"; a = 1 }
    /^fpo\.ameborsa\.com \{/ && !b { print "\treverse_proxy /api/tts 127.0.0.1:8790 # fpo-tts-proxy"; b = 1 }
  ' "$CF" | sudo tee "$CF.new" >/dev/null
  if sudo caddy validate --config "$CF.new" --adapter caddyfile; then
    sudo mv "$CF.new" "$CF"
    sudo systemctl reload caddy
    echo "Caddy: voice route added and reloaded."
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
curl -s --max-time 10 https://ameborsa.com/fpo/api/ai-health && echo
echo "Done: https://ameborsa.com/fpo/"
