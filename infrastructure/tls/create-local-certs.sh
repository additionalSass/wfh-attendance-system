#!/usr/bin/env bash
# Supply a new, private directory. Existing certificates are never replaced.
set -euo pipefail
umask 077
dir=${1:?Supply a new output directory}
mkdir -m 700 "$dir"
cd "$dir"
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 365 \
  -keyout ca.key -out ca.pem -subj '/CN=Local attendance development CA' \
  -addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign,cRLSign' 2>/dev/null
for name in attendance gateway workforce mysql; do
  openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes \
    -keyout "$name.key" -out "$name.csr" -subj "/CN=$name" 2>/dev/null
  usage=clientAuth
  san=DNS:gateway
  if [[ $name == attendance ]]; then usage=serverAuth; san=DNS:attendance,DNS:localhost,IP:127.0.0.1; fi
  if [[ $name == workforce || $name == mysql ]]; then usage=serverAuth; san="DNS:$name,DNS:localhost"; fi
  openssl x509 -req -in "$name.csr" -CA ca.pem -CAkey ca.key -CAcreateserial \
    -days 90 -out "$name.pem" -extfile <(printf '%s\n' 'basicConstraints=critical,CA:FALSE' \
      'keyUsage=critical,digitalSignature' "extendedKeyUsage=$usage" "subjectAltName=$san") 2>/dev/null
  rm "$name.csr"
done

