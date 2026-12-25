/**
 * Per-host settings overlay (openmastery multi-teacher, 2026-12-25): the
 * non-admin sections (appearance, general, graph, compaction) belong to each
 * host account — one teacher's theme/fonts are theirs, not every teacher's.
 * Provider/model sections (models, chat, agent, dictation, claudeCode) stay
 * in the global data/settings.json (admin-managed, shared).
 *
 * Stored as one row per (host_id, section) in rooms.db so it rides the same
 * /data volume + backup story as host accounts; values are the already
 * validated section bodies (JSON), never secrets.
 */
import { roomDb } from "./rooms.ts";

export const HOST_SETTINGS_SECTIONS = ["general", "appearance", "graph", "compaction"] as const;
export type HostSettingsSection = (typeof HOST_SETTINGS_SECTIONS)[number];
export function isHostSettingsSection(section: string): section is HostSettingsSection {
	return (HOST_SETTINGS_SECTIONS as readonly string[]).includes(section);
}

let ready = false;
function table(): void {
	if (ready) return;
	roomDb().exec(
		"CREATE TABLE IF NOT EXISTS host_settings (" +
			"host_id TEXT NOT NULL, section TEXT NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL, " +
			"PRIMARY KEY (host_id, section))",
	);
	ready = true;
}

/** All per-host section overrides for one host: {section: value}. */
export function readHostSettings(hostId: string): Record<string, unknown> {
	table();
	const rows = roomDb().prepare("SELECT section, value FROM host_settings WHERE host_id = ?").all(hostId) as
		| { section?: unknown; value?: unknown }[]
		| undefined;
	const out: Record<string, unknown> = {};
	for (const row of rows ?? []) {
		if (typeof row.section !== "string" || !isHostSettingsSection(row.section)) continue;
		try {
			out[row.section] = JSON.parse(String(row.value ?? ""));
		} catch {
			/* corrupt row: fall back to the global/default value */
		}
	}
	return out;
}

export function writeHostSettingsSection(hostId: string, section: HostSettingsSection, value: unknown, now = Date.now()): void {
	table();
	roomDb()
		.prepare("INSERT INTO host_settings (host_id, section, value, updated_at) VALUES (?, ?, ?, ?) " +
			"ON CONFLICT(host_id, section) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
		.run(hostId, section, JSON.stringify(value ?? {}), now);
}

export function deleteHostSettings(hostId: string): void {
	table();
	roomDb().prepare("DELETE FROM host_settings WHERE host_id = ?").run(hostId);
}
