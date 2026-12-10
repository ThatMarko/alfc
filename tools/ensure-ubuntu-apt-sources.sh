#!/bin/sh
set -eu

# Work around GitHub Actions ubuntu-26.04 runner image 20261207.23.1 booting
# some AWS VMs with an empty /etc/apt/sources.list.d/ubuntu.sources
# (https://github.com/actions/runner-images/issues/15501).
sources_file=/etc/apt/sources.list.d/ubuntu.sources

if [ ! -r /etc/os-release ]; then
  exit 0
fi

# shellcheck disable=SC1091
. /etc/os-release
if [ "${ID:-}" != "ubuntu" ]; then
  exit 0
fi

if [ -s "$sources_file" ]; then
  exit 0
fi

if [ -s /etc/apt/sources.list ] && grep -Eq '^[[:space:]]*deb[[:space:]]' /etc/apt/sources.list; then
  exit 0
fi

codename=${VERSION_CODENAME:-}
if [ -z "$codename" ]; then
  printf '%s\n' "Unable to determine Ubuntu codename from /etc/os-release." >&2
  exit 1
fi

arch=$(dpkg --print-architecture)
case "$arch" in
  amd64|i386)
    archive_uri=http://archive.ubuntu.com/ubuntu/
    security_uri=http://security.ubuntu.com/ubuntu/
    ;;
  *)
    archive_uri=http://ports.ubuntu.com/ubuntu-ports/
    security_uri=http://ports.ubuntu.com/ubuntu-ports/
    ;;
esac

write_sources() {
  if [ "$(id -u)" -eq 0 ]; then
    tee "$sources_file" >/dev/null
  else
    sudo tee "$sources_file" >/dev/null
  fi
}

printf '%s\n' "Restoring empty $sources_file for Ubuntu $codename ($arch) (actions/runner-images#15501)." >&2

write_sources <<EOF
Types: deb
URIs: $archive_uri
Suites: $codename $codename-updates $codename-backports
Components: main universe restricted multiverse
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg

Types: deb
URIs: $security_uri
Suites: $codename-security
Components: main universe restricted multiverse
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg
EOF
