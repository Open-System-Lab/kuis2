"use client";

/**
 * Host-side read-only view of the pending ll question. The host NEVER answers:
 * no inputs, no slider, no thinking field, no Send. Guests answer on their
 * phones; this card shows the same read-only options with the live room
 * distribution (counts + names). Reveal / Force reveal / Skip live in the
 * room panel and are the host's only controls.
 */
import { useCallback, useEffect, useState } from "react";
import { MessageResponse } from "@/components/ai-elements/message";
import { cn } from "@/lib/utils";

interface HostQuestionState {
	code: string;
	question: {
		id: number;
		tool: string;
		kind: "quiz" | "ask" | "explain";
		question: string;
		context?: string;
		mode: string;
		multiSelect: boolean;
		options: { letter: string; label: string; value: string }[];
		revealed: boolean;
		resolved?: boolean;
	} | null;
	distribution: { letter: string; label: string; count: number; names: string[] }[];
	answeredCount: number;
	meanConfidence: number | null;
	guests: { id: string; name: string }[];
}

export function HostQuestionDock({ chatId, tool }: { chatId: string; tool: string }) {
	const [state, setState] = useState<HostQuestionState | null>(null);

	const fetchState = useCallback(async () => {
		try {
			const res = await fetch(`/api/room/host?chatId=${encodeURIComponent(chatId)}`, { cache: "no-store" });
			if (res.ok) setState(await res.json() as HostQuestionState);
		} catch { /* keep last */ }
	}, [chatId]);

	useEffect(() => {
		void fetchState();
		const poll = setInterval(() => void fetchState(), 1000);
		return () => clearInterval(poll);
	}, [fetchState]);

	const q = state?.question;
	const total = state?.guests.length ?? 0;
	const label = q ? (q.tool === "probe" ? "Probe" : q.tool === "recall" ? "Recall" : q.kind === "quiz" ? "Check" : q.kind === "explain" ? "Explain" : "Question") : tool;
	const distByLetter = new Map((state?.distribution ?? []).map((d) => [d.letter, d]));

	return (
		<div data-testid="host-question-dock" data-readonly="1" className="px-4 py-3">
			<div className="mb-1 flex flex-wrap items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
				<span>{label}</span>
				{q?.multiSelect && <span>· select all that apply</span>}
				<span className="ml-auto rounded-full border border-border px-2 py-0.5 text-[10px] normal-case tracking-normal">host view · read-only</span>
			</div>
			{q && (
				<>
					<div className="mb-2 font-medium"><MessageResponse>{q.question}</MessageResponse></div>
					{q.context && <div className="mb-3 text-sm text-muted-foreground"><MessageResponse>{q.context}</MessageResponse></div>}
					{q.mode !== "text" && (
						<div data-testid="host-question-options" className="flex flex-col gap-2">
							{q.options.map((opt) => {
								const d = distByLetter.get(opt.letter);
								const pct = total > 0 ? Math.round(((d?.count ?? 0) / total) * 100) : 0;
								return (
									<div key={opt.letter} data-letter={opt.letter} data-count={d?.count ?? 0} className="flex flex-col gap-1 rounded-lg border border-border px-3 py-2 text-sm">
										<div className="flex items-start gap-3">
											<span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold">{opt.letter}</span>
											<span className="min-w-0 flex-1"><MessageResponse>{opt.label}</MessageResponse></span>
											<span className="shrink-0 font-mono text-sm tabular-nums" data-testid={`host-count-${opt.letter}`}>{d?.count ?? 0}</span>
										</div>
										<div className="h-1.5 overflow-hidden rounded-full bg-background">
											<div className={cn("h-full rounded-full bg-primary transition-[width] duration-200")} style={{ width: `${pct}%` }} />
										</div>
										{d && d.names.length > 0 && <div className="text-[11px] text-muted-foreground">{d.names.join(", ")}</div>}
									</div>
								);
							})}
						</div>
					)}
					<div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
						<span data-testid="host-question-answered">{state?.answeredCount ?? 0} / {total} guest{(total === 1) ? "" : "s"} answered</span>
						<span>mean confidence {state?.meanConfidence === null || state?.meanConfidence === undefined ? "—" : `${state.meanConfidence}%`}</span>
						<span>Guests answer on their devices — reveal, force reveal or skip from the room panel.</span>
					</div>
				</>
			)}
			{!q && <p className="text-xs text-muted-foreground">Loading question…</p>}
		</div>
	);
}
