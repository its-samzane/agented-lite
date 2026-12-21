# syntax=docker/dockerfile:1

# ---- build the bot ----
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# ---- the image that runs ----
FROM node:24-bookworm-slim

# Tools Claude Code often uses. Claude can install more with sudo; those last until the
# container is recreated, so add the ones you always want here.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl git jq less openssh-client procps python3 python3-pip python3-venv \
      ripgrep sudo tini unzip zip \
 && rm -rf /var/lib/apt/lists/*

# The image's "node" user becomes "agent". On Linux, the setup gives it your own user and
# group id, so the files in the workspace are yours.
ARG AGENT_UID=1000
ARG AGENT_GID=1000
RUN usermod --login agent --home /home/agent --move-home node \
 && groupmod --new-name agent node \
 && groupmod --non-unique --gid "${AGENT_GID}" agent \
 && usermod --non-unique --uid "${AGENT_UID}" --gid "${AGENT_GID}" agent \
 && echo 'agent ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/agent \
 && chmod 0440 /etc/sudoers.d/agent \
 && install -d -o agent -g agent /home/agent/workspace

# Claude Code, the official npm package. "./setup.sh update" changes CLAUDE_CODE_REFRESH,
# so the rebuild fetches the newest version.
ARG CLAUDE_CODE_VERSION=latest
ARG CLAUDE_CODE_REFRESH=0
RUN echo "Claude Code ${CLAUDE_CODE_VERSION} (${CLAUDE_CODE_REFRESH})" \
 && npm install --global --no-audit --no-fund "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
 && npm cache clean --force \
 && claude --version

COPY --from=build /app/node_modules /app/node_modules
COPY --from=build /app/dist /app/dist
COPY package.json /app/package.json
COPY --chmod=0755 docker/entrypoint.sh /usr/local/bin/entrypoint.sh

# Versions come with the image, so Claude Code does not update itself.
ENV NODE_ENV=production \
    DISABLE_AUTOUPDATER=1 \
    LANG=C.UTF-8
WORKDIR /home/agent/workspace
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/entrypoint.sh"]
CMD ["node", "/app/dist/main.js"]
