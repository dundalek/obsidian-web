#!/bin/bash
set -e

BROWSER="${TARGET_BROWSER:-chrome}"
VERSION=$(jq -r '.version' package.json)
export ARCHIVE="obsidian-${VERSION}.${BROWSER}.zip"

npm run build-icons
TARGET_BROWSER=$BROWSER npm run build
cd dist/
zip -r ../$ARCHIVE ./
