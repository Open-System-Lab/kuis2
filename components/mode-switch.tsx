"use client";

/** Belajar mandiri (practice) | Ruang kelas live (teach): the one mode switch.
 * Shared by the home screen, the new-session draft and the chat header so the
 * three surfaces can never drift. The choice persists in sessionStorage so a
 * reload or a return to a new session keeps it. */
import { DumbbellIcon, PresentationIcon } from "lucide-react";

export const MODE_STORAGE_KEY = "kuis2.mode";
export type SessionMode = "teach" | "practice";

export function storeSessionMode(mode: SessionMode): void {
	try { window.sessionStorage.setItem(MODE_STORAGE_KEY, mode); } catch { /* private mode */ }
}

export function readStoredSessionMode(): SessionMode | null {
	try {
		const stored = window.sessionStorage.getItem(MODE_STORAGE_KEY);
		return stored === "practice" || stored === "teach" ? stored : null;
	} catch {
		return null;
	}
}

export function ModeSwitch({
	mode,
	onChange,
	testId = "mode-switch",
	className = "inline-flex items-center gap-1 rounded-full border border-border bg-card/95 p-1 shadow-lg backdrop-blur",
}: {
	mode: SessionMode;
	onChange: (mode: SessionMode) => void;
	testId?: string;
	className?: string;
}) {
	return (
		<div role="group" aria-label="Mode" data-testid={testId} className={className}>
			{(["practice", "teach"] as const).map((m) => (
				<button
					key={m}
					type="button"
					data-testid={`${testId}-${m}`}
					aria-pressed={mode === m}
					onClick={() => onChange(m)}
					className={
						"flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors " +
						(mode === m
							? "bg-primary text-primary-foreground"
							: "text-muted-foreground hover:bg-accent hover:text-foreground")
					}
				>
					{m === "practice" ? <DumbbellIcon aria-hidden="true" className="size-3.5" /> : <PresentationIcon aria-hidden="true" className="size-3.5" />}
					{m === "practice" ? "Belajar mandiri" : "Ruang kelas live"}
				</button>
			))}
		</div>
	);
}
