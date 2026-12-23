#!/usr/bin/env bash
# A private copy of HQ on https://localhost:8787 with an empty database and one owner key, for app tests.
# Usage: server.sh <new or empty work folder>. Writes ca.pem, key.txt and server.pid there.
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
mkdir -p "$1"; work=$(cd "$1" && pwd)
cd "$repo"
if [ ! -f "$work/ca.pem" ]; then
  openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=HQ app test" -keyout "$work/ca.key" -out "$work/ca.pem" \
    -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign" 2>/dev/null
  openssl req -newkey rsa:2048 -nodes -subj "/CN=localhost" -keyout "$work/tls.key" -out "$work/tls.csr" 2>/dev/null
  printf 'subjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' > "$work/ext"
  openssl x509 -req -in "$work/tls.csr" -CA "$work/ca.pem" -CAkey "$work/ca.key" -set_serial 0x$(openssl rand -hex 8) -days 30 -extfile "$work/ext" -out "$work/tls.pem" 2>/dev/null
fi
wrangler="npx --yes wrangler@4.177.0"
$wrangler dev --port 8787 --local-protocol https --https-key-path "$work/tls.key" --https-cert-path "$work/tls.pem" \
  --persist-to "$work/state" > "$work/server.log" 2>&1 &
echo $! > "$work/server.pid"
ok=; for _ in $(seq 60); do curl -fsS --cacert "$work/ca.pem" https://localhost:8787/api/biz/status >/dev/null 2>&1 && { ok=1; break; }; sleep 2; done
[ -n "$ok" ] || { tail -40 "$work/server.log"; exit 1; }
if [ ! -f "$work/key.txt" ]; then
  key=hq_$(openssl rand -hex 24)
  hash=$(printf %s "$key" | openssl dgst -sha256 -r | cut -d' ' -f1)
  $wrangler d1 execute virtual-company-business --local --persist-to "$work/state" \
    --command "INSERT INTO access_keys (id, label, role, key_hash, single_use) VALUES ('key-apptest', 'App test', 'owner', '$hash', 0)" >/dev/null
  printf %s "$key" > "$work/key.txt"
fi
echo "HQ test copy is up"
