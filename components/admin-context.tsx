"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

/**
 * Admin flag for UI gating: provider/model settings are admin-only
 * (ADMIN_EMAILS / hosts.role=admin, same probe the sidebar uses).
 * AdminProvider starts false (fail-closed) and flips true only on
 * `{admin:true}`; the bare context default is only for unit/SSR frames
 * rendered outside AppShell (admin-like). Server routes enforce the gate.
 */
const AdminContext = createContext(true);

export function useIsAdmin(): boolean {
	return useContext(AdminContext);
}

export function AdminProvider({ children }: { children: ReactNode }) {
	const [admin, setAdmin] = useState(false);
	useEffect(() => {
		let live = true;
		fetch("/api/admin?probe=1", { cache: "no-store" })
			.then((r) => (r.ok ? r.json() : null))
			.then((d: { admin?: boolean } | null) => { if (live && d?.admin) setAdmin(true); })
			.catch(() => { /* guests / offline: never admin */ });
		return () => { live = false; };
	}, []);
	return <AdminContext.Provider value={admin}>{children}</AdminContext.Provider>;
}
