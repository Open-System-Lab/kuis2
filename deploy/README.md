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

- `/usr/local/bin/openmastery-autodeploy` follows
  `https://github.com/Open-System-Lab/openmastery/releases/latest`, extracts the
  `standalone-<sha>` tag, and runs `/usr/local/bin/openmastery-deploy <sha>` when
  it differs from `/srv/openmastery/current`.
- `openmastery-autodeploy.timer` runs it every 60s (oneshot service, journal
  `openmastery-autodeploy`). A new main push is live within ~1 minute of the
  standalone workflow publishing its release.

The old workflow step that SSH'd from the runner is gone (it always timed out).
`VPS_DEPLOY_KEY` and the `deploy` forced-command wrapper remain for manual
operator deploys over ssh from ebot/tailnet.

### Push trigger via ntfy.sh

The standalone workflow also POSTs the built sha to the secret topic
`OM_DEPLOY_NTFY_TOPIC` on `ntfy.sh` after publishing the release.
`openmastery-ntfy-receiver.service` on the VM polls that topic every 15s and
deploys a message only after validating: exactly 7 lowercase hex chars, the
release asset `openmastery-<sha>.tar.gz` exists, and `<sha>` is on `main`
(GitHub compare API). Invalid messages are logged and ignored. The 60s pull
timer above stays as the fallback; whichever sees the new sha first deploys.
