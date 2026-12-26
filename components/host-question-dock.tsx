"use client";

/**
 * Host-side read-only view of the pending ll question. The host NEVER answers:
 * no inputs, no slider, no thinking field, no Send. Guests answer on their
 * phones; this card shows the same read-only options with the live room
 * distribution (counts + names) and carries the resolve controls the host owns
 * (Reveal & continue / Force reveal / Skip).
 *
 * Collapsible like ll's question dock: tapping the header toggles a one-line
 * summary (label + ~60 chars + counter + live mini counts). Collapse state is
 * local to this host view, persists while the same question stays open, and a
 * new question always arrives expanded. Guests keep their expanded card.
 */
import { useCallback, useEffect, useRef, useState } from "react";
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
		explanation?: string | null;
		correctLetters?: string[] | null;
	} | null;
	distribution: { letter: string; label: string; count: number; names: string[] }[];
	answeredCount: number;
	meanConfidence: number | null;
	reaction: string | null;
	guests: { id: string; name: string }[];
}

export function HostQuestionDock({ chatId, tool }: { chatId: string; tool: string }) {
	const [state, setState] = useState<HostQuestionState | null>(null);
	const [status, setStatus] = useState<"loading" | "ok" | "error">("loading");
	const [loadError, setLoadError] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [collapsed, setCollapsed] = useState(false);
	const lastQuestionId = useRef<number | null>(null);

	const fetchState = useCallback(async () => {
		try {
			const res = await fetch(`/api/room/host?chatId=${encodeURIComponent(chatId)}`, { cache: "no-store", credentials: "same-origin" });
			if (res.ok) {
				setState(await res.json() as HostQuestionState);
				setStatus("ok");
				setLoadError("");
			} else {
				setLoadError(`Couldn't load question (${res.status})`);
				setStatus("error");
			}
		} catch {
			setLoadError("Couldn't load question");
			setStatus("error");
		}
	}, [chatId]);

	useEffect(() => {
		void fetchState();
		const poll = setInterval(() => void fetchState(), 1000);
		return () => clearInterval(poll);
	}, [fetchState]);

	const q = state?.question;

	// A new question always arrives expanded; same question keeps its state.
	useEffect(() => {
		if (q?.id !== undefined && lastQuestionId.current !== q.id) {
			lastQuestionId.current = q.id;
			setCollapsed(false);
		}
	}, [q?.id]);

	const total = state?.guests.length ?? 0;
	const label = q ? (q.tool === "probe" ? "Probe" : q.tool === "recall" ? "Recall" : q.kind === "quiz" ? "Check" : q.kind === "explain" ? "Explain" : "Question") : tool;
	const distByLetter = new Map((state?.distribution ?? []).map((d) => [d.letter, d]));
	const correctSet = new Set(q?.correctLetters ?? []);
	const summary = q
		? (() => {
			const plain = q.question.replace(/\s+/g, " ").trim();
			return plain.length > 60 ? `${plain.slice(0, 60)}…` : plain;
		})()
		: "";

	const reveal = async () => {
		if (!state?.code || !q || busy) return;
		setBusy(true);
		setError("");
		try {
			const res = await fetch("/api/room/reveal", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ code: state.code, questionId: q.id, force: state.answeredCount === 0 }),
			});
			if (res.ok) setState(await res.json() as HostQuestionState);
			else {
				const body = await res.json().catch(() => ({})) as { error?: string };
				setError(body.error || "Could not reveal");
			}
		} finally {
			setBusy(false);
		}
	};

	const skip = async () => {
		if (!state?.code || !q || busy) return;
		setBusy(true);
		setError("");
		try {
			const res = await fetch("/api/room/skip", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ code: state.code, questionId: q.id }),
			});
			if (res.ok) setState(await res.json() as HostQuestionState);
			else {
				const body = await res.json().catch(() => ({})) as { error?: string };
				setError(body.error || "Could not skip");
			}
		} finally {
			setBusy(false);
		}
	};

	return (
		<div data-testid="host-question-dock" data-readonly="1" data-collapsed={collapsed ? "1" : "0"} className="px-4 py-2">
			{q ? (
				<>
					<div className="flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-1 py-1.5">
						<button
							type="button"
							data-testid="host-question-toggle"
							aria-expanded={!collapsed}
							onClick={() => setCollapsed((c) => !c)}
							className="flex min-w-0 flex-1 basis-[55%] items-center gap-2 rounded-md px-1 py-1 text-left hover:bg-accent/40"
						>
							<span className="shrink-0 text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
							<span data-testid="host-question-summary" className="min-w-0 flex-1 truncate text-sm text-foreground/85">{summary}</span>
							{collapsed && q.mode !== "text" && (
								<span data-testid="host-mini-counts" className="shrink-0 whitespace-nowrap font-mono text-[10px] text-muted-foreground">
									{q.options.slice(0, 4).map((o) => `${o.letter}${distByLetter.get(o.letter)?.count ?? 0}`).join(" ")}
								</span>
							)}
							<span data-testid="host-question-counter" className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">{state?.answeredCount ?? 0}/{total}</span>
							<span className="shrink-0 text-xs font-medium text-muted-foreground">{collapsed ? "Expand ▾" : "Collapse ▴"}</span>
						</button>
						<div className="ml-auto flex shrink-0 items-center gap-1.5" data-testid="host-question-controls">
							{q.resolved ? (
								<span data-testid="host-question-resolved" className="text-[11px] font-medium text-success">Resolved ✓ — continuing…</span>
							) : (
								<>
									<button
										type="button"
										data-testid="host-reveal"
										disabled={busy || q.revealed}
										onClick={() => void reveal()}
										className="min-h-7 rounded-md bg-primary px-2 text-xs font-medium text-primary-foreground disabled:opacity-50"
									>
										{busy ? "Working…" : q.revealed ? "Revealed" : state?.answeredCount ? "Reveal & continue" : "Force reveal"}
									</button>
									<button
										type="button"
										data-testid="host-skip"
										disabled={busy}
										onClick={() => void skip()}
										className="min-h-7 rounded-md border border-border px-2 text-xs font-medium hover:bg-accent disabled:opacity-50"
									>
										Skip
									</button>
								</>
							)}
						</div>
					</div>
					{!collapsed && (
						<>
							<div className="mb-2 mt-1 font-medium"><MessageResponse>{q.question}</MessageResponse></div>
							{q.context && <div className="mb-3 text-sm text-muted-foreground"><MessageResponse>{q.context}</MessageResponse></div>}
							{q.mode !== "text" && (
								<div data-testid="host-question-options" className="flex flex-col gap-2">
									{q.options.map((opt) => {
										const d = distByLetter.get(opt.letter);
										const pct = total > 0 ? Math.round(((d?.count ?? 0) / total) * 100) : 0;
										const isRight = q.revealed && correctSet.has(opt.letter);
										return (
											<div key={opt.letter} data-letter={opt.letter} data-count={d?.count ?? 0} className={cn("flex flex-col gap-1 rounded-lg border px-3 py-2 text-sm", isRight ? "border-success" : "border-border")}>
												<div className="flex items-start gap-3">
													<span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold">{opt.letter}</span>
													<span className="min-w-0 flex-1"><MessageResponse>{opt.label}</MessageResponse>{isRight && <span className="mt-1 block text-xs font-medium text-success">✓ correct</span>}</span>
													<span className="shrink-0 font-mono text-sm tabular-nums" data-testid={`host-count-${opt.letter}`}>{d?.count ?? 0}</span>
												</div>
												<div className="h-1.5 overflow-hidden rounded-full bg-background">
													<div className="h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${pct}%` }} />
												</div>
												{d && d.names.length > 0 && <div className="text-[11px] text-muted-foreground">{d.names.join(", ")}</div>}
											</div>
										);
									})}
								</div>
							)}
							<div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
								<span>mean confidence {state?.meanConfidence === null || state?.meanConfidence === undefined ? "—" : `${state.meanConfidence}%`}</span>
								<span className="rounded-full border border-border px-2 py-0.5 text-[10px] uppercase tracking-wide">host view · read-only</span>
							</div>
							{q.revealed && q.explanation && (
								<div data-testid="host-question-explanation" className="mt-3 rounded-lg border border-border bg-background p-3 text-sm">
									<div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Explanation · shown to guests</div>
									<MessageResponse>{q.explanation}</MessageResponse>
								</div>
							)}
							{q.revealed && state?.reaction && (
								<div data-testid="host-question-reaction" className="mt-3 rounded-lg border border-border bg-background p-2.5 text-xs leading-relaxed">
									<div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">AI reaction</div>
									<MessageResponse>{state.reaction}</MessageResponse>
								</div>
							)}
							<div className="mt-2 text-[11px] text-muted-foreground">
								{state?.answeredCount
									? "Guests answered — Reveal & continue sends the room answer to the session and shows the explanation to guests."
									: "No guest answers yet — the question waits. Force reveal shows the explanation and advances as skipped; Skip advances without revealing."}
							</div>
							{error && <p className="mt-2 text-xs text-error" role="alert">{error}</p>}
						</>
					)}
				</>
			) : status === "loading" ? (
				<p className="text-xs text-muted-foreground">Loading question…</p>
			) : status === "error" ? (
				<p role="alert" data-testid="host-question-error" className="text-xs text-destructive">{loadError}</p>
			) : (
				<p data-testid="host-question-empty" className="text-xs text-muted-foreground">No pending question</p>
			)}
		</div>
	);
}
