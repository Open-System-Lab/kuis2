const STORAGE_KEY = "kuis2.audience";
const SVG_USER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
const SVG_PRESENT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3h20"/><path d="M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3"/><path d="m7 21 5-5 5 5"/></svg>';

const ITEMS = [
  { value: "solo", label: "Mandiri", title: "Mandiri — Kamu belajar sendiri.", icon: SVG_USER },
  { value: "room", label: "Presenter", title: "Presenter — Kamu memandu; peserta masuk lewat kode.", icon: SVG_PRESENT },
];

function readAudience() {
  try {
    const stored = window.sessionStorage.getItem(STORAGE_KEY);
    return stored === "solo" || stored === "room" ? stored : null;
  } catch {
    return null;
  }
}

function writeAudience(value) {
  try { window.sessionStorage.setItem(STORAGE_KEY, value); } catch { /* private mode */ }
}

export function activate(ctx) {
  ctx.registerComposerBar({
    mount(container, context, signal) {
      let current = context.surface === "session"
        ? (context.audience ?? readAudience() ?? "solo")
        : (readAudience() ?? new URLSearchParams(window.location.search).get("audience") ?? "solo");
      // Read from storage on home/draft so a reload keeps the plugin's choice.
      if (context.surface !== "session" && (current !== "solo" && current !== "room")) current = "solo";

      const group = document.createElement("div");
      group.className = "psw-group";
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", "Belajar dengan");
      group.setAttribute("data-testid", "presenter-switch");

      const buttons = ITEMS.map((item) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "psw-button";
        button.setAttribute("data-testid", `presenter-switch-${item.value}`);
        button.title = item.title;
        button.innerHTML = `${item.icon}<span>${item.label}</span>`;
        button.addEventListener("click", () => {
          if (signal.aborted) return;
          if (context.surface === "session") {
            if (item.value === current) return;
            writeAudience(item.value);
            // Audience is fixed once created: switch opens a fresh draft of
            // the same kind with that audience; live session never flips.
            const params = new URLSearchParams();
            if (context.kind === "practice") params.set("mode", "practice");
            params.set("audience", item.value);
            window.location.assign(`/chat/new?${params.toString()}`);
            return;
          }
          writeAudience(item.value);
          sync(item.value);
        });
        group.append(button);
        return button;
      });

      const sync = (value) => {
        current = value;
        for (const [index, button] of buttons.entries()) {
          button.setAttribute("aria-pressed", String(ITEMS[index].value === value));
        }
      };
      sync(current === "room" ? "room" : "solo");

      container.append(group);
      const cleanup = () => { group.remove(); };
      signal.addEventListener("abort", cleanup, { once: true });
      return cleanup;
    },
  });
}
