import type { MetadataRoute } from "next";

/**
 * PWA manifest (app/manifest.ts → served at /manifest.webmanifest by Next).
 *
 * Without this file Chrome on Android only offers "Add to Home screen" →
 * a plain bookmark shortcut. A manifest with display:"standalone" + 192/512
 * icons + a service worker is what turns it into a real installable app.
 *
 * Icons come from the app's own mark (build/icon.png, the squircle orbit
 * tile) rendered to 192/512 and padded variants for maskable/iOS.
 * background_color/theme_color = #141414, the dark theme's page background,
 * so the splash screen does not flash white.
 */
export default function manifest(): MetadataRoute.Manifest {
	return {
		name: "LearnHarness",
		short_name: "LearnHarness",
		description: "A teacher agent with a memory — sessions, quizzes, and a knowledge graph of what you know.",
		start_url: "/",
		scope: "/",
		display: "standalone",
		orientation: "portrait-primary",
		background_color: "#141414",
		theme_color: "#141414",
		icons: [
			{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
			{ src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
			{ src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
		],
	};
}
