#!/usr/bin/env bash
# Build the SPA and assemble the nginx_buildpack staging dir (./deploy) used by manifest.yaml.
set -euo pipefail
cd "$(dirname "$0")/.."
npm run build
rm -rf deploy && mkdir -p deploy/public
cp -R dist/* deploy/public/
cp nginx/nginx.conf nginx/mime.types deploy/
echo "Staged ./deploy — now run: cf push"
