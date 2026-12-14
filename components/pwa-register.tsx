"use client";

/**
 * Registers the PWA service worker (public/sw.js) so Chrome on Android
 * offers a real "Install app" instead of a plain shortcut.
 *
 * Skipped in the Electron shell — the desktop app is already an app and must
 * not gain a SW (its renderer would then intercept navigations too). Skipped
 * outside a secure context, where service workers are unavailable anyway.
 */
import { useEffect } from "react";

export default function PwaRegister() {
	useEffect(() => {
		if (!window.isSecureContext) return;
		if (navigator.userAgent.includes("Electron")) return;
		if (!("serviceWorker" in navigator)) return;
		navigator.serviceWorker.register("/sw.js").catch(() => {
			// Installability degrades to a shortcut; nothing else depends on it.
		});
	}, []);
	return null;
}
