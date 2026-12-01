#!/bin/sh
# Mounted volumes (Fly, Docker) arrive owned by root: hand /data to the unprivileged
# "node" user, then run the app as that user.
set -e
mkdir -p /data/uploads
chown -R node:node /data
exec su-exec node "$@"
