# Presenter switch

Community plugin (`id: presenter-switch`). Renders the **Mandiri | Presenter**
control above the composer on home, new-session drafts and sessions through the
host's generic composer-bar slot (`ctx.registerComposerBar`).

- **Mandiri** (`solo`): independent study (default).
- **Presenter** (`room`): presenter; the session is created with
  `audience: "room"` and mints a join code.

The control writes `sessionStorage["kuis2.audience"]` only. It never changes the
session kind (`teaching` / `practice`), which stays the sidebar's door and the
chat record's `kind`. Switching on an open session never flips it: the control
opens `/chat/new?audience=…` with the same kind.

Install by copying `manifest.json`, `main.js`, `styles.css` to
`<data>/plugins/presenter-switch/dist/` and enabling `presenter-switch` in
`plugins-state.json` (or via `/api/plugins/presenter-switch`).
