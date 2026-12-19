# =============================================================================
# Backups (codename Hunsford) container image: Node.js and Samba.
# Run it with the host's network (it needs port 445 and Bonjour).
# =============================================================================
# Small official Node.js image (Alpine Linux).
FROM node:22-alpine
# Samba: the file server Time Machine backs up to.
RUN apk add --no-cache samba samba-common-tools
# Run the app from /app.
WORKDIR /app
# Copy the application code (see .dockerignore for what's left out).
COPY app/ /app/
# Settings and Samba's own files; the backups themselves.
RUN mkdir -p /data /backups
# 8093: the pages. 445: the Time Machine disk.
EXPOSE 8093 445
# Ask the app whether it's healthy every 30 seconds.
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8093/health || exit 1
# Start the server (it starts Samba itself).
CMD ["node", "server.js"]
