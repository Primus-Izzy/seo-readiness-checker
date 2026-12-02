#!/bin/sh
# End-to-end scans against the fixture web in e2e/fixtures.ts.
#
# The scanner refuses loopback and private addresses on purpose, so the fixture
# web is served from 203.0.113.10, a documentation address, inside a private
# network namespace where that address is aliased onto the loopback interface.
# Nothing outside the namespace is touched, the SSRF guard runs unmodified, and
# fixture hostnames reach it through the resolver seam the unit tests already use.
#
# Needs Linux with unshare (util-linux), ip (iproute2) and openssl. Run it as
# root, or as a user allowed to create user namespaces. On Ubuntu 24.04, which
# restricts those, run it through sudo:
#   sudo env "PATH=$PATH" npm run test:e2e --workspace=backend
set -eu
cd "$(dirname "$0")/.."

if [ "${E2E_INSIDE_NETNS:-}" = "1" ]; then
  ip link set lo up
  ip addr add 203.0.113.10/32 dev lo
  # Aliased with nothing listening, so a connection to it is refused at once.
  ip addr add 203.0.113.11/32 dev lo
  exec node --import tsx --test e2e/*.e2e.test.ts
fi

TLS_DIR=$(mktemp -d)
trap 'rm -rf "$TLS_DIR"' EXIT

# A throwaway CA and a certificate for *.fixture.test, trusted through
# NODE_EXTRA_CA_CERTS by this test run only.
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=seo-readiness-checker e2e CA" \
  -keyout "$TLS_DIR/ca.key" -out "$TLS_DIR/ca.pem" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=*.fixture.test" \
  -keyout "$TLS_DIR/site.key" -out "$TLS_DIR/site.csr" 2>/dev/null
printf 'subjectAltName=DNS:*.fixture.test\nextendedKeyUsage=serverAuth\n' > "$TLS_DIR/site.ext"
openssl x509 -req -days 1 -in "$TLS_DIR/site.csr" -CA "$TLS_DIR/ca.pem" -CAkey "$TLS_DIR/ca.key" \
  -CAcreateserial -extfile "$TLS_DIR/site.ext" -out "$TLS_DIR/site.pem" 2>/dev/null

export E2E_INSIDE_NETNS=1 E2E_TLS_DIR="$TLS_DIR" NODE_EXTRA_CA_CERTS="$TLS_DIR/ca.pem"
if [ "$(id -u)" = "0" ]; then
  unshare --net sh "$0" "$@"
else
  unshare --net --map-root-user sh "$0" "$@"
fi
