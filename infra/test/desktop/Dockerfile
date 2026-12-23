# What `bun run testDesktopE2e` runs in on a Linux host that lacks a desktop build's packages. The checkout, Bun and the
# caches are mounted, so the image holds only what apt and rustup install.
FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 RUSTUP_HOME=/opt/rustup CARGO_HOME=/opt/cargo PATH=/opt/cargo/bin:$PATH
COPY packages.txt /tmp/packages.txt
RUN apt-get update && xargs -a /tmp/packages.txt apt-get install -y --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*
# No toolchain here: rustup installs the one native/desktop/rust-toolchain.toml pins, into the mounted cache.
RUN curl -fsSL https://sh.rustup.rs | sh -s -- -y --default-toolchain none --profile minimal
