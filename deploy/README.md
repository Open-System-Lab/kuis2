# OpenMastery deploy — systemd + nginx (no docker on the VPS)

Host: 2 GB Ubuntu 24.04 VPS (`46.8.226.197`). Node 26.15.1 x64 runs the Next
standalone bundle built by `.github/workflows/standalone.yml`; nginx keeps
`127.0.0.1:3007` for the cloudflared tunnel (`/ws` → 3006, rest → 3005).

## Layout

```
/srv/openmastery/releases/<sha>/   extracted openmastery-<sha>.tar.gz
/srv/openmastery/current -> releases/<sha>        (rollback = flip this)
/srv/openmastery/env               root:root 0600, EnvironmentFile
/data/                             LH_DATA_DIR: rooms.db, chats/, graph/, cookie salt, sweep.log
```

Unit `deploy/openmastery.service` → `/etc/systemd/system/openmastery.service`.
nginx: copy `nginx-kuis2.conf` → `/etc/nginx/sites-available/openmastery.conf`,
`ln -s` into `sites-enabled/`, remove `sites-enabled/default`, `nginx -t && systemctl reload nginx`.

## Node pin

GHA builds on `ubuntu-24.04` with Node 26.15.1 x64 — same distro/glibc/arch as the
VPS, so `npm ci` installs the linux-x64 native packages (`@napi-rs/canvas`,
`@resvg/resvg-js`, `sherpa-onnx-*`). The app stores SQLite via the built-in
`node:sqlite` (there is no `better-sqlite3` dependency); the workflow gates
`DatabaseSync` + the native packages on the built bundle instead of a
better-sqlite3 require.

## Deploy / rollback

```sh
SHA=<sha>   # asset openmastery-$SHA.tar.gz from release standalone-$SHA
curl -fL -o /tmp/om.tar.gz \
  "https://github.com/Open-System-Lab/openmastery/releases/download/standalone-$SHA/openmastery-$SHA.tar.gz"
tar -xzf /tmp/om.tar.gz -C /srv/openmastery/releases
ln -sfn "/srv/openmastery/releases/$SHA" /srv/openmastery/current
systemctl restart openmastery
curl -s -o /dev/null -w '%{http_code}\n' https://openmastery.app/login   # 200
```

Rollback: `ln -sfn /srv/openmastery/releases/<old-sha> /srv/openmastery/current && systemctl restart openmastery`.

## Autodeploy (pull timer on the VPS)

GitHub-hosted runners cannot reach `46.8.226.197` (the HostVDS security group
`openmastery-locked` only lets in ebot `168.110.211.212` and tailnet `100.64/10`;
runners see TCP timeouts on 22/80/443), so the deploy is pulled from the VM:

- `/usr/local/bin/openmastery-autodeploy` (repo copy:
  `deploy/openmastery-autodeploy.sh`) lists the repo's releases via the
  GitHub API and picks the `standalone-<sha>` release with the newest
  `created_at`, then runs `/usr/local/bin/openmastery-deploy <sha>` when it
  differs from `/srv/openmastery/current`. (Do not use `/releases/latest`: it
  lagged and returned an older tag, which caused a rollback during testing.)
- Never-downgrade guard: the API call is cache-busted (`Cache-Control:
  no-cache` + a time query param), because a cached list missing the new
  release once picked the previous release and downgraded `current`. Even if
  the current tag is missing from the list, a candidate whose `created_at` is
  older than the current release directory's mtime (when it was deployed) is
  skipped, so the poll can never move `current` backwards.
- `openmastery-autodeploy.timer` runs it every 180s (oneshot service, journal
  `openmastery-autodeploy`); the ntfy receiver is the fast path.
- `/usr/local/bin/openmastery-deploy` takes a `flock` on
  `/run/openmastery-deploy.lock` and exits early if the requested sha is
  already current, so concurrent timer + ntfy deploys serialize instead of
  fighting; it restarts the service, health-checks `127.0.0.1:3005/login`, and
  rolls back to the previous release if that fails.

The old workflow step that SSH'd from the runner is gone (it always timed out),
and the now-unused GitHub secret `VPS_DEPLOY_KEY` was deleted. The
forced-command wrapper (`om-deploy-wrapper` → `openmastery-deploy`) and the
operator key on ebot (`~/.ssh/openmastery-deploy`) remain for manual deploys
over ssh from ebot/tailnet.

### Push trigger via ntfy.sh

The standalone workflow also POSTs the built sha to the secret topic
`OM_DEPLOY_NTFY_TOPIC` on `ntfy.sh` after publishing the release.
`openmastery-ntfy-receiver.service` on the VM polls that topic every 15s and
deploys a message only after validating: exactly 7 lowercase hex chars, the
release asset `openmastery-<sha>.tar.gz` exists, and `<sha>` is on `main`
(GitHub compare API, status must be `identical` — the current main tip).
Invalid messages are logged and ignored. The 180s pull timer above stays as the
fallback; whichever sees the new sha first deploys, and the flock in
`openmastery-deploy` makes the second a no-op.

## Uploads (Cloudflare R2) + per-host file jail

Uploads are server-proxied to a **private** R2 bucket (no presigned URLs, no
bucket CORS needed). Browser paperclip/drop → `POST /api/uploads` (host
cookie) → SigV4 `PutObject` under
`[S3_PREFIX/]users/<host_id>/uploads/<uuid>/<safe-name>` → `/uploads/<id>/<name>`
reference inserted in the composer; the agent `read` tool fetches it through
the same host-scoped server path. `GET /api/uploads/<id>` streams it back to
the owning host only (other hosts: 404).

Env (server-only, in `/srv/openmastery/env`; never `NEXT_PUBLIC_*`):

| var | meaning |
| --- | --- |
| `S3_ENDPOINT` | `https://<account>.r2.cloudflarestorage.com` |
| `S3_BUCKET` | private bucket (`openmastery`) |
| `S3_REGION` | `auto` |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | bucket-scoped R2 token |
| `S3_PREFIX` | optional key prefix (e.g. `openmastery`) |
| `UPLOAD_MAX_BYTES` | server-side size cap, default 25 MiB |
| `NEXT_PUBLIC_COMPOSER_ATTACH=1` | build-time only (CI) to show the paperclip |

Per-host isolation: agent file tools (`read`/`ls`/`find`/`grep`) run under the
chat owner's host scope — `/data/users/<host_id>/` is the home and the only
allowed folder; paths canonicalise through `realpath` before containment so
symlinks and `..` cannot escape, and upload reads verify the `uploads` row's
`host_id`. State is app-enforced (single Node process/UID, no shell tool in
the agent registry); `/data/users/<host_id>/` holds only that host's files.
