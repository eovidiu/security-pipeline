# Runner image for eovidiu/security-pipeline: Pi coding agent + semgrep + trivy +
# Cloudflare's security-audit skill, on Node 22 (wa-gatweay's runtime: TypeScript/ESM,
# npm, node:22-bookworm-slim in its own Dockerfile). No secrets are baked in;
# OPENROUTER_API_KEY is passed with `docker run -e` at job time.
FROM node:22-bookworm-slim

ARG PI_VERSION=1.6.1
ARG SEMGREP_VERSION=1.187.0
ARG TRIVY_VERSION=0.76.2
# cloudflare/security-audit-skill HEAD on 2026-09-14
ARG SKILL_SHA=c1c8a8c1471069fb0e188eeaff69b8e8db6564a8

# Pi requires Node >= 22.19.0.
RUN node -e 'const [a,b]=process.versions.node.split(".").map(Number); if (a<22 || (a===22 && b<19)) { console.error("Node " + process.version + " < 22.19.0"); process.exit(1) }'

# ripgrep and fd-find back Pi's grep/find tools; without them Pi downloads them at runtime.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       git curl ca-certificates python3 python3-pip python3-venv jq \
       ripgrep fd-find \
    && rm -rf /var/lib/apt/lists/* \
    && git config --system --add safe.directory '*'

RUN npm install -g --ignore-scripts "@earendil-works/pi-coding-agent@${PI_VERSION}" \
    && npm cache clean --force \
    && pi --version

RUN python3 -m venv /opt/semgrep \
    && /opt/semgrep/bin/pip install --no-cache-dir "semgrep==${SEMGREP_VERSION}" \
    && ln -s /opt/semgrep/bin/semgrep /usr/local/bin/semgrep \
    && semgrep --version

RUN set -eu; \
    case "$(dpkg --print-architecture)" in \
      amd64) arch=64bit ;; \
      arm64) arch=ARM64 ;; \
      *) echo "unsupported arch"; exit 1 ;; \
    esac; \
    tarball="trivy_${TRIVY_VERSION}_Linux-${arch}.tar.gz"; \
    base="https://github.com/aquasecurity/trivy/releases/download/v${TRIVY_VERSION}"; \
    cd /tmp; \
    curl -fsSLO "${base}/${tarball}"; \
    curl -fsSL "${base}/trivy_${TRIVY_VERSION}_checksums.txt" | grep " ${tarball}\$" | sha256sum -c -; \
    tar -xzf "${tarball}" -C /usr/local/bin trivy; \
    rm -f "${tarball}"; \
    trivy --version

# The skill lives in skills/security-audit/ of the upstream repo; flatten it so
# /skills/security-audit/SKILL.md is the entry point.
RUN git clone https://github.com/cloudflare/security-audit-skill /tmp/security-audit-skill \
    && git -C /tmp/security-audit-skill checkout --detach "${SKILL_SHA}" \
    && mkdir -p /skills \
    && mv /tmp/security-audit-skill/skills/security-audit /skills/security-audit \
    && rm -rf /tmp/security-audit-skill \
    && test -f /skills/security-audit/SKILL.md

COPY scripts/release-gate.mjs /opt/scripts/release-gate.mjs

ENV PI_OFFLINE=1 \
    PI_TELEMETRY=0 \
    PI_SKIP_VERSION_CHECK=1

WORKDIR /workspace
