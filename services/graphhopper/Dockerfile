# syntax=docker/dockerfile:1
#
# Offlead's GraphHopper: the router behind the Worker's POST /loops.
# Multi-arch (linux/amd64 and linux/arm64): Oracle Always Free ARM and a small
# x86 VPS both work from the same file. Build from the REPO ROOT, so the areas
# tool (pipeline/spikes/graphhopper/areas.java) is in the context:
#
#   docker build -f services/graphhopper/Dockerfile -t offlead-graphhopper .
#
# The image holds the pinned jar (jar.env: version and SHA-256), the config and
# the models, but no graph. The graph is built into the /data volume:
#
#   docker run --rm -v gh-data:/data offlead-graphhopper build-graph   # weekly, ~UK
#   docker run -d  -v gh-data:/data -p 127.0.0.1:8989:8989 offlead-graphhopper   # serve
#
# It listens on 0.0.0.0:8989 INSIDE the container and has no TLS or token:
# never publish the port to the internet. Put the proxy in deploy/ in front.
# Base images are pinned by version; pin by digest too once you have pulled them
# (docker buildx imagetools inspect <image>).

# ---- 1. fetch and verify the jar, compile the areas tool --------------------
FROM eclipse-temurin:21.0.12_8-jdk-jammy AS tools
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /build
COPY services/graphhopper/jar.env ./
RUN set -eu; . ./jar.env; \
    curl -fsSL --retry 3 -o graphhopper-web.jar "$GH_JAR_URL"; \
    echo "$GH_SHA256  graphhopper-web.jar" | sha256sum -c -
# javac wants the file named after its public class (GhAreas).
COPY pipeline/spikes/graphhopper/areas.java ./GhAreas.java
RUN mkdir classes && javac -cp graphhopper-web.jar -d classes GhAreas.java

# ---- 2. runtime: a JRE, osmium for the weekly build, nothing else -----------
FROM eclipse-temurin:21.0.12_8-jre-jammy
RUN apt-get update && apt-get install -y --no-install-recommends osmium-tool curl ca-certificates perl-base \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --no-create-home --home-dir /opt/graphhopper gh \
    && mkdir /data && chown gh /data
WORKDIR /opt/graphhopper
COPY --from=tools /build/graphhopper-web.jar ./graphhopper-web.jar
COPY --from=tools /build/classes ./areas-classes
COPY services/graphhopper/config.yml services/graphhopper/jar.env services/graphhopper/common.sh \
     services/graphhopper/serve.sh services/graphhopper/build-graph.sh services/graphhopper/entrypoint.sh ./
COPY services/graphhopper/models ./models

# 3g of heap holds the UK graph (see README.md for sizing); the container's
# limit should be about 1.5 GB above it. GH_BIND=0.0.0.0 lets the proxy reach it
# on the private network; the admin port stays on the loopback.
ENV DATA_DIR=/data GH_BIND=0.0.0.0 GH_XMX=3g
VOLUME /data
USER gh
EXPOSE 8989
HEALTHCHECK --interval=30s --timeout=5s --start-period=180s --retries=3 \
    CMD curl -fsS http://127.0.0.1:8989/health | grep -qx OK
ENTRYPOINT ["./entrypoint.sh"]
CMD ["serve"]
