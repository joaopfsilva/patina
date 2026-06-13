# Deploying the web app

The web app is **100% static** — there is no backend. Decode, editing, and
export all run in the visitor's browser, so "hosting" just means serving the
files in `dist/`.

```bash
pnpm build      # produces dist/
```

Pick whichever fits your VPS:

## Option A — Docker (nginx)

```bash
docker build -f deploy/Dockerfile -t lightroom-web .
docker run -p 80:80 lightroom-web
```

The image builds the site and serves it with [nginx.conf](nginx.conf)
(SPA fallback, correct `application/wasm` MIME, long-cache for hashed assets).

## Option B — Caddy (automatic HTTPS)

Copy `dist/` to the server, then run Caddy with [Caddyfile](Caddyfile):

```bash
rsync -a dist/ user@your-vps:/srv/lightroom/
# on the VPS, after editing the Caddyfile's `:80` to your domain:
caddy run --config deploy/Caddyfile
```

Caddy fetches a Let's Encrypt certificate automatically once you set a domain.

## Option C — plain nginx

Copy `dist/` to the server, drop [nginx.conf](nginx.conf) into
`/etc/nginx/conf.d/`, point `root` at your `dist/` path, and reload nginx.

## Notes

- **No special headers required.** The libraw WASM runs single-threaded in a
  Web Worker, so cross-origin isolation (COOP/COEP) is *not* needed.
- Because it's static, you can skip the VPS entirely and use a free static host
  (Cloudflare Pages, Netlify, GitHub Pages). A VPS is the right call only if you
  want full control or your own box.
- Heavy RAW files (100 MP / 100 MB+) decode slowly in the browser and can hit
  tab-memory limits — that's what the native app (see `src-tauri/`) is for.
