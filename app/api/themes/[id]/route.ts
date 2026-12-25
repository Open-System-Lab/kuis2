/**
 * DELETE /api/themes/[id] (theme wave, 2026-11-04) — remove an imported
 * theme. Presets cannot be removed (400); an unknown id is a 404. When
 * the removed theme was active, the record falls back to "default" and
 * every color override stays exactly as it was.
 */

import { isBuiltinThemeId } from "@/src/core";
import { readHostSettings, readSettingsRecord, requestHostId, themeStore, writeHostSettingsSection, writeSettingsRecord } from "@/src/server";

export const dynamic = "force-dynamic";

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
	const { id } = await ctx.params;
	if (isBuiltinThemeId(id)) return Response.json({ error: `"${id}" is a built-in theme` }, { status: 400 });
	const theme = themeStore.readTheme(id);
	if (!theme) return Response.json({ error: `unknown theme "${id}"` }, { status: 404 });
	themeStore.deleteTheme(id);
	// The active theme is a per-host appearance field; the global record stays
	// the fallback for hosts without an overlay. Heal whichever still names it.
	const hostId = requestHostId(request);
	const hostAppearance = hostId ? (readHostSettings(hostId).appearance as { theme?: string } | undefined) : undefined;
	if (hostId && hostAppearance?.theme === id) {
		writeHostSettingsSection(hostId, "appearance", { ...hostAppearance, theme: "default" });
	}
	const record = readSettingsRecord();
	if (record?.appearance?.theme === id) {
		writeSettingsRecord({ ...record, appearance: { ...record.appearance, theme: "default" } });
	}
	return Response.json({ theme });
}
