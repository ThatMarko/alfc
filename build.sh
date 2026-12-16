#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${ROOT_DIR}"
rm -rf dist
bun run build

if [[ -n "${ALFC_RELEASE_VERSION:-}" ]]; then
  RELEASE_TAG="${ALFC_RELEASE_VERSION}"
else
  RELEASE_TAG="v$(bun -e 'console.log((await Bun.file("package.json").json()).version)')"
fi
RELEASE_TAG="${RELEASE_TAG#v}"
RELEASE_NAME="alfc-v${RELEASE_TAG}-linux-x64"
RELEASE_DIR="dist/${RELEASE_NAME}"
SOURCE_DATE_EPOCH="${SOURCE_DATE_EPOCH:-$(git log -1 --pretty=%ct 2>/dev/null || echo 0)}"

mkdir -p "${RELEASE_DIR}"
cp server/dist/alfc "${RELEASE_DIR}/"
cp -r frontend/build "${RELEASE_DIR}/frontend"
cp bootstrap/scripts/linux/install.sh bootstrap/scripts/linux/uninstall.sh bootstrap/scripts/linux/run.sh bootstrap/scripts/linux/alfc.service "${RELEASE_DIR}/"
cp alfc.config.json LICENSE ./*.md "${RELEASE_DIR}/"

mkdir -p "${RELEASE_DIR}/plasmoid"
cp -r plasmoid/package "${RELEASE_DIR}/plasmoid/package"
cp plasmoid/install.sh plasmoid/uninstall.sh plasmoid/*.md "${RELEASE_DIR}/plasmoid/"
mkdir -p "${RELEASE_DIR}/common" "${RELEASE_DIR}/aur" "${RELEASE_DIR}/assets"
cp common/*.md "${RELEASE_DIR}/common/"
cp aur/README.md "${RELEASE_DIR}/aur/"
cp assets/screenshot.png "${RELEASE_DIR}/assets/"
mkdir -p "${RELEASE_DIR}/omarchy"
cp omarchy/install.sh omarchy/uninstall.sh omarchy/manage.py "${RELEASE_DIR}/omarchy/"
cp -r omarchy/module "${RELEASE_DIR}/omarchy/module"

if [[ -f tools/check_docs.py ]]; then
  python3 tools/check_docs.py "${RELEASE_DIR}"
fi

find "${RELEASE_DIR}" -exec touch -h -d "@${SOURCE_DATE_EPOCH}" {} +
tar --sort=name --mtime="@${SOURCE_DATE_EPOCH}" --owner=0 --group=0 --numeric-owner -C dist -cf - "${RELEASE_NAME}" | gzip -n > "dist/${RELEASE_NAME}.tar.gz"
printf 'Build complete: %s/dist/%s.tar.gz\n' "${ROOT_DIR}" "${RELEASE_NAME}"
