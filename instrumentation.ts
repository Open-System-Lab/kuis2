/** Plugins use the documented per-server initialization hook. A plugin failure
 * must not prevent access to existing learning data or teaching/practice. */
export async function register() {
	if (process.env.NEXT_RUNTIME === "nodejs") {
		const { initializeModelCatalog } = await import("./src/server/remote-model-catalog.ts");
		initializeModelCatalog();
		const { initializePlugins } = await import("./src/server/plugins.ts");
		try { await initializePlugins(); }
		catch (error) { console.error("[plugins] Initialization failed; plugin management will report the error:", error); }
		const { ensureCookieSaltFile } = await import("./src/server/room-auth.ts");
		ensureCookieSaltFile();
		if (process.env.NEXT_PHASE !== "phase-production-build" && process.env.KUIS2_SWEEP_DISABLED !== "1") {
			try {
				const { startRoomSweep } = await import("./src/server/rooms.ts");
				startRoomSweep();
			} catch (error) {
				console.error("[kuis2-sweep] failed to start:", error);
			}
		}
		if (process.env.KUIS2_WS_DISABLED !== "1") {
			try {
				const { startRoomWs } = await import("./src/server/room-ws.ts");
				startRoomWs();
			} catch (error) {
				console.error("[kuis2-ws] failed to start:", error);
			}
		}
		if (process.env.NEXT_PHASE !== "phase-production-build" && !process.env.KUIS2_HOST_PASSWORD) {
			console.warn("[openmastery] KUIS2_HOST_PASSWORD is not set — admin break-glass disabled; host accounts and signup still work.");
		}
	}
}
