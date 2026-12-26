"use client";

/** Mandiri (solo) | Presenter (room) — the "Belajar dengan" switch. The session
 * kind (Diajarkan/Latihan) is the separate axis chosen in the sidebar; this
 * switch NEVER writes kind. Shared by home, the new-session draft and the chat
 * dock so the three surfaces can never drift. The choice persists in
 * sessionStorage so a reload or a return to a new session keeps it. */
import { PresentationIcon, UserIcon } from "lucide-react";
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

const DESCRIPTIONS: Record<ChatAudience, string> = {
	solo: "Mandiri — Kamu belajar sendiri.",
	room: "Presenter — Kamu memandu; peserta masuk lewat kode.",
};

export function AudienceSwitch({
	audience,
	onChange,
	testId = "audience-switch",
	compact = false,
	className = compact
		? "inline-flex items-center gap-0.5 rounded-full border border-border/80 bg-card/95 p-0.5"
		: "inline-flex items-center gap-1 rounded-full border border-border bg-card/95 p-1 shadow-lg backdrop-blur",
}: {
	audience: ChatAudience;
	onChange: (audience: ChatAudience) => void;
	testId?: string;
	/** Small segmented-control form for the chat dock. */
	compact?: boolean;
	className?: string;
}) {
	return (
		<div role="group" aria-label="Belajar dengan" data-testid={testId} className={className}>
			{(["solo", "room"] as const).map((a) => (
				<button
					key={a}
					type="button"
					data-testid={`${testId}-${a}`}
					aria-pressed={audience === a}
					title={DESCRIPTIONS[a]}
					onClick={() => onChange(a)}
					className={
						(compact
							? "flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium transition-colors "
							: "flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors ") +
						(audience === a
							? "bg-primary text-primary-foreground"
							: "text-muted-foreground hover:bg-accent hover:text-foreground")
					}
				>
					{a === "solo"
						? <UserIcon aria-hidden="true" className={compact ? "size-3" : "size-3.5"} />
						: <PresentationIcon aria-hidden="true" className={compact ? "size-3" : "size-3.5"} />}
					{a === "solo" ? "Mandiri" : "Presenter"}
				</button>
			))}
		</div>
	);
}
