"use client";

/** Teach | Practice — the session KIND switch (original d9baa1a/5e51291 footer
 *  control). Independent of the presenter-switch plugin's audience pill. */
import { DumbbellIcon } from "lucide-react";

export type SessionKind = "teach" | "practice";

export function KindSwitch({ mode, onChange, testId = "kind-switch" }: {
	mode: SessionKind;
	onChange: (mode: SessionKind) => void;
	testId?: string;
}) {
	return (
		<div className="flex items-center gap-0.5 rounded-md border border-border/60 bg-background p-0.5" data-testid={testId}>
			{(["teach", "practice"] as const).map((m) => (
				<button
					key={m}
					type="button"
					data-testid={`${testId}-${m}`}
					aria-pressed={mode === m}
					onClick={() => onChange(m)}
					className={
						"flex items-center gap-1 rounded-sm px-2 py-0.5 text-[11px] uppercase tracking-wider transition-colors " +
						(mode === m ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground")
					}
				>
					{m === "practice" ? <DumbbellIcon aria-hidden="true" className="size-3" /> : null}
					{m === "teach" ? "Belajar" : "Latihan"}
				</button>
			))}
		</div>
	);
}
