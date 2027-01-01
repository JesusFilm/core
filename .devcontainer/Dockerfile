# Update the VARIANT arg in docker-compose.yml to pick a Node version
ARG VARIANT=22-bookworm@sha256:7dd2504a6a3c37d493a05f89b0b9e3bcae0456e5aef1c489a83835b116f93b1c
FROM mcr.microsoft.com/devcontainers/typescript-node:${VARIANT} AS base

# Update args in docker-compose.yaml to set the UID/GID of the "node" user.
ARG USER_UID=1000
ARG USER_GID=$USER_UID
RUN if [ "$USER_GID" != "1000" ] || [ "$USER_UID" != "1000" ]; then groupmod --gid $USER_GID node && usermod --uid $USER_UID --gid $USER_GID node; fi


FROM base as final

# The base digest contains an older Node. Install the security release in nvm
# and select it for both non-interactive tools and the node user's login shell.
ARG NODE_VERSION=22.23.5
RUN su node -c ". /usr/local/share/nvm/nvm.sh && nvm install ${NODE_VERSION} && nvm alias default ${NODE_VERSION}"
ENV PATH="/usr/local/share/nvm/versions/node/v${NODE_VERSION}/bin:${PATH}"
RUN node -e "require('node:assert/strict').equal(process.versions.node, '${NODE_VERSION}')"

# Enable corepack at build time so container startup only needs to prepare pnpm
RUN corepack enable

# https://www.postgresql.org/download/linux/debian/
# required to install postgresql-client-13
RUN sh -c 'echo "deb [signed-by=/usr/share/keyrings/postgresql-archive.keyring.gpg] https://apt.postgresql.org/pub/repos/apt $(lsb_release -cs)-pgdg main" > /etc/apt/sources.list.d/pgdg.list'
RUN wget --quiet -O - https://www.postgresql.org/media/keys/ACCC4CF8.asc | gpg --dearmor | tee /usr/share/keyrings/postgresql-archive.keyring.gpg

# doppler
RUN curl -sLf --retry 3 --tlsv1.2 --proto "=https" 'https://packages.doppler.com/public/cli/gpg.DE2A7741A397C129.key' | gpg --dearmor -o /usr/share/keyrings/doppler-archive-keyring.gpg
RUN echo "deb [signed-by=/usr/share/keyrings/doppler-archive-keyring.gpg] https://packages.doppler.com/public/cli/deb/debian any-version main" | tee /etc/apt/sources.list.d/doppler-cli.list

# solves "failed to fetch URL Hash Sum mismatch error"
# see: https://github.com/docker/for-mac/issues/7025
RUN echo 'Acquire::http::Pipeline-Depth 0;' > /etc/apt/apt.conf.d/99fixbadproxy && \
    echo 'Acquire::http::No-Cache true;' >> /etc/apt/apt.conf.d/99fixbadproxy && \
    echo 'Acquire::BrokenProxy true;' >> /etc/apt/apt.conf.d/99fixbadproxy
    
# Install additional OS packages.
RUN apt-get update && export DEBIAN_FRONTEND=noninteractive \
    && apt-get -y install --no-install-recommends gnupg2 libpixman-1-dev libcairo2-dev \
    libpango1.0-dev postgresql-client-13 chromium apt-transport-https ca-certificates curl \
    gnupg doppler ffmpeg ripgrep

# [Optional] Uncomment if you want to install an additional version of node using nvm
# ARG EXTRA_NODE_VERSION=20
# RUN su node -c "source /usr/local/share/nvm/nvm.sh && nvm install ${EXTRA_NODE_VERSION}"

# install global node modules
RUN su node -c "npm install -g npm@latest"

# Install Claude Code CLI (as node user so binary lands in /home/node/.local/bin)
USER node
RUN curl -fsSL https://claude.ai/install.sh | bash
USER root

WORKDIR /home/node

# install github action runner
RUN curl https://raw.githubusercontent.com/nektos/act/master/install.sh | bash
RUN mv bin/act /usr/bin/
RUN rm -rf bin

# install OpenTofu (replaces terraform — see infrastructure/*.tf)
# The version is pinned because the installer otherwise looks up the latest one
# through GitHub's anonymous API, and the build fails once its hourly limit is used up.
ARG OPENTOFU_VERSION=1.13.14
RUN curl -fsSL https://get.opentofu.org/install-opentofu.sh -o /tmp/install-opentofu.sh \
    && chmod +x /tmp/install-opentofu.sh \
    && /tmp/install-opentofu.sh --install-method standalone --opentofu-version "${OPENTOFU_VERSION}" \
    && rm /tmp/install-opentofu.sh

RUN mkdir /home/node/.doppler \
    && chown -R node /home/node/.doppler