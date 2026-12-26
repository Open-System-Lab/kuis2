"use client";

/** Data-only audience storage shared with the presenter-switch plugin (which
 * owns the Mandiri | Presenter control). Core reads the chosen value at
 * session creation; the control itself lives in the plugin. */
import type { ChatAudience } from "@/src/core";

export const AUDIENCE_STORAGE_KEY = "kuis2.audience";

export function storeSessionAudience(audience: ChatAudience): void {
	try { window.sessionStorage.setItem(AUDIENCE_STORAGE_KEY, audience); } catch { /* private mode */ }
}

export function readStoredSessionAudience(): ChatAudience | null {
	try {
		const stored = window.sessionStorage.getItem(AUDIENCE_STORAGE_KEY);
		return stored === "solo" || stored === "room" ? stored : null;
	} catch {
		return null;
	}
}
