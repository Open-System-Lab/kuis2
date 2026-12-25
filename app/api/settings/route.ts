/**
 * GET /api/settings — THE user settings record (settings-storage wave,
 * 2026-09-19): the whole delta record at data/settings.json (config.
 * SETTINGS_FILE, via the SettingsStore port). Non-secret by construction —
 * secrets live in auth.json / .env.local and never enter this record.
 *
 *   GET → 200 {settings} (the sanitized delta record — absent keys mean
 *         "factory default", never guessed server-side) or 200
 *         {settings: null} on first boot.
 *
 * Section writes go through PUT /api/settings/[section]; the chat defaults
 * also remain writable via the legacy /api/settings/defaults alias.
 * Resolution to concrete values is the client's/core's job
 * (core/settings-resolution.ts resolveSettings — browser-safe). The response
 * also carries a non-persisted dictationEngine selection (or null) resolved
 * with live legacy Deepgram key presence.
 */

import { readSettingsSnapshot, fileAccessConfigurationError, keyValue, readHostSettings } from "@/src/server";
import { requestHostId } from "@/src/server";
import { selectedDictationEngine } from "@/src/core";

export const dynamic = "force-dynamic";

export async function GET(request?: Request) {
	const fileAccessError = fileAccessConfigurationError();
	const { settings: baseSettings, dictationRoutingValid } = readSettingsSnapshot();
	// Non-admin sections (appearance etc.) are per host: overlay this teacher's rows.
	const hostId = request ? requestHostId(request) : null;
	const overlay = hostId ? readHostSettings(hostId) : {};
	const settings = baseSettings || Object.keys(overlay).length
		? { version: 1, ...(baseSettings ?? {}), ...overlay }
		: null;
	// Runtime selection, not part of the saved record: only an explicit
	// choice or an existing Deepgram key enables dictation. Reconfirmed
	// by the recorder before it captures any audio.
	const dictationEngine = dictationRoutingValid
		? selectedDictationEngine(settings?.dictation?.engine, Boolean(keyValue("DEEPGRAM_API_KEY")?.trim()))
		: undefined;
	return Response.json({ settings, dictationEngine, ...(fileAccessError ? { fileAccessError } : {}) }, { headers: { "Cache-Control": "no-store" } });
}
