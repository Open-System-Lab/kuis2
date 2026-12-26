"use client";

import type { ChatAudience } from "@/src/core";
import type { PluginSnapshot } from "@/components/plugin-manager";

/** Derived-only pause state: a presenter (audience=room) session whose
 *  presenter-switch plugin is not active shows a quiet notice instead of
 *  the composer. Never reads or writes session data itself. */
export function presenterPluginPaused(audience: ChatAudience, snapshot: PluginSnapshot): boolean {
	if (audience !== "room" || snapshot.loading || snapshot.error) return false;
	const plugin = snapshot.plugins.find(entry => entry.info.id === "presenter-switch");
	return !(plugin?.info.enabled === true && plugin.phase !== "error");
}

export function PresenterPausedNotice({ isAdmin, onOpenSettings }: { isAdmin: boolean; onOpenSettings: () => void }) {
	return (
		<div data-testid="presenter-plugin-off-notice" role="status" className="flex flex-col items-start gap-2 px-4 py-3 text-sm text-muted-foreground">
			<p>Presenter mode is off — enable the Presenter switch plugin to continue this room.</p>
			{isAdmin ? (
				<button
					type="button"
					data-testid="presenter-plugin-off-action"
					onClick={onOpenSettings}
					className="rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-accent"
				>
					Open plugin settings
				</button>
			) : (
				<button
					type="button"
					disabled
					data-testid="presenter-plugin-off-action"
					className="rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-muted-foreground"
				>
					Ask your admin to enable the Presenter switch
				</button>
			)}
		</div>
	);
}

export function RoomPausedBanner() {
	return (
		<span
			data-testid="room-paused-banner"
			className="flex shrink-0 items-center gap-1.5 rounded-full border border-border/80 px-2.5 py-1 text-xs font-medium uppercase tracking-wide text-muted-foreground"
		>
			Room paused — plugin disabled
		</span>
	);
}
