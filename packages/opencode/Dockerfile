FROM alpine AS base

# Disable the runtime transpiler cache by default inside Docker containers.
# On ephemeral containers, the cache is not useful
ARG BUN_RUNTIME_TRANSPILER_CACHE_PATH=0
ENV BUN_RUNTIME_TRANSPILER_CACHE_PATH=${BUN_RUNTIME_TRANSPILER_CACHE_PATH}
RUN apk add libgcc libstdc++ ripgrep

FROM base AS build-amd64
COPY dist/opencode-linux-x64-baseline-musl/bin/opencode /usr/local/bin/opencode
RUN ln -sf /usr/local/bin/opencode /usr/local/bin/crewstation

FROM base AS build-arm64
COPY dist/opencode-linux-arm64-musl/bin/opencode /usr/local/bin/opencode
RUN ln -sf /usr/local/bin/opencode /usr/local/bin/crewstation

ARG TARGETARCH
FROM build-${TARGETARCH}
RUN opencode --version
RUN crewstation --version
ENTRYPOINT ["/bin/sh", "-c", "if command -v crewstation >/dev/null 2>&1; then exec crewstation \"$@\"; fi; exec opencode \"$@\"", "--"]
