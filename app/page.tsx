import { headers } from "next/headers";
import { Home } from "@/components/home";
import { Landing } from "@/components/landing";
import { dokuConfig, dokuReady, hostIdFromCookieHeader, readHostSettings, readSettingsRecord } from "@/src/server";
import { resolveSettings, slotsConfigured } from "@/src/core";

// Dynamic: the configured state is server-rendered into the page (the
// setup CTA's truth on the first frame), and every navigation re-reads the
// record (dynamic routes aren't cached client-side).
export const dynamic = "force-dynamic";

export default async function HomePage() {
	const cookie = (await headers()).get("cookie");
	const hostId = hostIdFromCookieHeader(cookie);
	// Logged-out visitors get the public landing (/ is public in isPublicPath);
	// a valid host cookie still renders the app exactly as before.
	if (!hostId) return <Landing checkoutReady={dokuReady(dokuConfig())} />;
	// First-run gate (model-slots wave): chats cannot start until the user
	// has picked all three slots — the dock shows the CTA while the raw
	// record's models section lacks any slot pin.
	const record = readSettingsRecord();
	// GRAPH RENDERING (owner, 2026-10-06): off = the home's main view is
	// the chains view. Resolved through the one core resolver (missing
	// section / absent key → factory default on); re-read per navigation.
	// graph is a per-host section: this host's overlay wins over the global default.
	const overlay = readHostSettings(hostId);
	const scoped = record || Object.keys(overlay).length ? { ...(record ?? { version: 1 }), ...overlay } : null;
	const rendering = resolveSettings(scoped).graph.rendering;
	return (
		<Home initialConfigured={slotsConfigured(record?.models)} rendering={rendering} />
	);
}
