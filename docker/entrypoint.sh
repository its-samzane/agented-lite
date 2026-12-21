#!/bin/sh
# Starts as root only to make sure the workspace belongs to "agent", then runs everything
# as "agent": Claude Code does not skip permission prompts for root.
set -eu

if [ "$(id -u)" = 0 ]; then
  uid=$(id -u agent)
  for dir in /home/agent /home/agent/workspace; do
    if [ -d "$dir" ] && [ "$(stat -c %u "$dir")" != "$uid" ]; then
      # on Docker Desktop the owner of a shared folder cannot change, and need not
      chown agent:agent "$dir" 2>/dev/null || true
    fi
  done
  export HOME=/home/agent USER=agent LOGNAME=agent
  exec setpriv --reuid=agent --regid=agent --init-groups -- "$@"
fi
exec "$@"
