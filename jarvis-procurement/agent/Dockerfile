# Imagen oficial de Playwright (incluye Chromium y dependencias del sistema)
FROM mcr.microsoft.com/playwright/python:v1.49.1-jammy

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 DISPLAY=:99 TZ=UTC DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
        xvfb x11vnc novnc websockify tini \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY jarvis_procurement ./jarvis_procurement
COPY tests ./tests
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh && useradd -m -u 10001 jarvis \
    && mkdir -p /data/browser-profile /data/storage && chown -R jarvis:jarvis /data && chmod 2775 /data/storage && chmod 700 /data/browser-profile
USER jarvis

ENTRYPOINT ["/usr/bin/tini", "--", "/entrypoint.sh"]
CMD ["worker"]
