"use client";

import { useCallback, useEffect, useState } from "react";
import { MessageResponse } from "@/components/ai-elements/message";
import { cn } from "@/lib/utils";

interface HostState {
	code: string;
	chatId: string;
	title: string;
	joinUrl: string;
	guests: { id: string; name: string }[];
	answeredCount: number;
	meanConfidence: number | null;
	reaction: string | null;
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
	answers: { guestId: string; name: string; letters: string[]; confidence: number | null; thinking: string | null; text: string | null }[];
}

export function RoomPanel({ chatId, title }: { chatId: string; title: string }) {
	const [open, setOpen] = useState(true);
	const [code, setCode] = useState<string | null>(null);
	const [state, setState] = useState<HostState | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [copied, setCopied] = useState(false);

	const fetchHost = useCallback(async (c: string) => {
		const res = await fetch(`/api/room/host?code=${encodeURIComponent(c)}`, { cache: "no-store" });
		if (res.ok) setState(await res.json() as HostState);
	}, []);

	// The room is minted the moment the session exists (POST /api/chats and
	// POST /api/chat do it server-side). This mount check makes the chip show
	// the code on the first render and self-heals older sessions.
	useEffect(() => {
		let cancelled = false;
		let timer: ReturnType<typeof setTimeout> | null = null;
		const ensure = async () => {
			if (cancelled) return;
			setError("");
			try {
				const res = await fetch(`/api/room/host?chatId=${encodeURIComponent(chatId)}`, { cache: "no-store" });
				if (res.ok) {
					const data = await res.json() as HostState;
					if (!cancelled) { setCode(data.code); setState(data); }
					return;
				}
				if (res.status === 404) {
					const created = await fetch("/api/room/create", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ chatId }),
					});
					const data = await created.json().catch(() => ({})) as { code?: string; error?: string };
					if (!created.ok || !data.code) { if (!cancelled) setError(data.error || "Could not create room"); return; }
					if (!cancelled) setCode(data.code);
					return;
				}
				const body = await res.json().catch(() => ({})) as { error?: string };
				if (!cancelled) setError(body.error || "Could not load room");
			} catch {
				if (!cancelled) setError("Could not load room");
			}
			if (!cancelled) timer = setTimeout(() => void ensure(), 1500);
		};
		void ensure();
		return () => { cancelled = true; if (timer) clearTimeout(timer); };
	}, [chatId]);

	useEffect(() => {
		if (!open || !code) return;
		void fetchHost(code);
		const poll = setInterval(() => void fetchHost(code), 1500);
		return () => clearInterval(poll);
	}, [open, code, fetchHost]);

	const reveal = async () => {
		if (!code || busy) return;
		setBusy(true);
		try {
			const res = await fetch("/api/room/reveal", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ code, questionId: state?.question?.id, force: (state?.answeredCount ?? 0) === 0 }),
			});
			if (res.ok) setState(await res.json() as HostState);
		} finally {
			setBusy(false);
		}
	};

	const skip = async () => {
		if (!code || busy) return;
		setBusy(true);
		try {
			const res = await fetch("/api/room/skip", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ code, questionId: state?.question?.id }),
			});
			if (res.ok) setState(await res.json() as HostState);
		} finally {
			setBusy(false);
		}
	};

	const copy = async () => {
		if (!state) return;
		try {
			await navigator.clipboard.writeText(state.joinUrl);
			setCopied(true);
			setTimeout(() => setCopied(false), 1500);
		} catch { /* ignore */ }
	};

	const total = state?.guests.length ?? 0;
	const q = state?.question ?? null;
	return (
		<>
			<button
				type="button"
				data-testid="room-button"
				onClick={() => setOpen((v) => !v)}
				className="lh-no-drag flex shrink-0 items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs font-medium uppercase tracking-wide transition-colors hover:bg-accent"
			>
				<span className="text-primary">●</span>
				{code ?? "Room"}
			</button>
			{open && (
				<div
					data-testid="room-panel"
					className="fixed right-4 top-[72px] z-50 flex max-h-[calc(100dvh-96px)] w-[min(400px,calc(100vw-32px))] flex-col gap-3 overflow-y-auto rounded-xl border border-border bg-card p-4 text-sm shadow-xl"
				>
					<div className="flex items-center justify-between gap-2">
						<div>
							<p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Live room</p>
							<div data-testid="room-code" className="font-mono text-3xl font-semibold tracking-[0.2em]">{state?.code ?? code ?? "······"}</div>
						</div>
						<button type="button" onClick={() => setOpen(false)} className="rounded-md border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-accent" aria-label="Close room panel">Close</button>
					</div>
					{error && <p className="text-red-400" role="alert">{error}</p>}
					{state && (
						<>
							<div className="flex items-center gap-2">
								<code data-testid="room-join-url" className="min-w-0 flex-1 break-all rounded-md border border-border bg-background px-2 py-1 font-mono text-xs">{state.joinUrl}</code>
								<button type="button" onClick={() => void copy()} className="shrink-0 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent">{copied ? "Copied" : "Copy"}</button>
							</div>
							<div className="text-xs text-muted-foreground" data-testid="room-guests">
								{total === 0 ? "No guests yet" : `${total} guest${total === 1 ? "" : "s"}: ${state.guests.map((g) => g.name).join(", ")}`}
							</div>
							{!q && <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">Waiting for the session to pose a question. Ask the host session to start probing or teaching.</p>}
							{q && (
								<div className="flex flex-col gap-3 border-t border-border pt-3">
									<div>
										<div className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{q.tool === "probe" ? "Probe" : q.kind === "quiz" ? "Quiz" : q.kind === "ask" ? "Question" : "Explain"}{q.multiSelect ? " · multi-select" : ""}</div>
										<div className="font-medium"><MessageResponse>{q.question}</MessageResponse></div>
									</div>
									<div data-testid="room-distribution" className="flex flex-col gap-2">
										{state.distribution.map((d) => {
											const pct = total > 0 ? Math.round((d.count / total) * 100) : 0;
											return (
												<div key={d.letter} data-letter={d.letter} data-count={d.count} className="flex flex-col gap-1">
													<div className="flex items-center gap-2 text-xs">
														<span className={cn("flex size-5 shrink-0 items-center justify-center rounded-full border font-semibold", q.correctLetters?.includes(d.letter) ? "border-green-500 text-green-500" : "border-border")}>{d.letter}</span>
														<span className="min-w-0 flex-1 truncate">{d.label}</span>
														<span className="shrink-0 font-mono tabular-nums">{d.count}</span>
													</div>
													<div className="h-1.5 overflow-hidden rounded-full bg-background">
														<div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
													</div>
													{d.names.length > 0 && <div className="text-[11px] text-muted-foreground">{d.names.join(", ")}</div>}
												</div>
											);
										})}
									</div>
									<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
										<span data-testid="room-answered">{state.answeredCount} / {total} answered</span>
										<span>mean confidence {state.meanConfidence === null ? "—" : `${state.meanConfidence}%`}</span>
										{q.revealed && <span className="font-medium text-green-500">Revealed ✓</span>}
									</div>
									{state.reaction && (
										<div data-testid="room-reaction" className="rounded-lg border border-border bg-background p-2.5 text-xs leading-relaxed">
											<div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">AI reaction</div>
											<MessageResponse>{state.reaction}</MessageResponse>
										</div>
									)}
									{!state.reaction && state.answeredCount > 0 && (
										<div className="text-xs text-muted-foreground">AI reaction thinking…</div>
									)}
									{q.explanation && (
										<div className="rounded-lg border border-border bg-background p-2.5 text-xs">
											<div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Committed explanation {q.revealed ? "(revealed)" : "(hidden from guests)"}</div>
											<MessageResponse>{q.explanation}</MessageResponse>
										</div>
									)}
									{q.resolved ? (
										<div data-testid="room-resolved" className="text-xs font-medium text-green-500">Resolved ✓ — waiting for the next question…</div>
									) : (
										<>
											{q.revealed && <div className="text-xs font-medium text-green-500">Revealed ✓</div>}
											<div className="flex flex-wrap gap-2">
												<button
													type="button"
													data-testid="room-reveal"
													disabled={q.revealed || busy}
													onClick={() => void reveal()}
													className="min-h-10 flex-1 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-50"
												>
													{q.revealed ? "Revealed" : busy ? "Working…" : state.answeredCount > 0 ? "Reveal & continue" : "Force reveal"}
												</button>
												<button
													type="button"
													data-testid="room-skip"
													disabled={busy}
													onClick={() => void skip()}
													className="min-h-10 rounded-md border border-border px-3 text-sm font-medium hover:bg-accent disabled:opacity-50"
												>
													Skip
												</button>
											</div>
											{state.answeredCount === 0 && (
												<div className="text-[11px] text-muted-foreground">No guest answers yet — the question waits. Force reveal advances without a learner answer (skipped); Skip advances without revealing.</div>
											)}
										</>
									)}
								</div>
							)}
							{state.answers.length > 0 && (
								<div className="flex flex-col gap-1.5 border-t border-border pt-3">
									<div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Who picked what</div>
									{state.answers.map((a, i) => (
										<div key={i} className="text-xs">
											<span className="font-medium">{a.name}</span>{" "}
											<span className="font-mono">{a.letters.length ? a.letters.join(",") : (a.text ?? "—")}</span>
											{a.confidence !== null && <span className="text-muted-foreground"> · {a.confidence}%</span>}
											{a.thinking && <span className="text-muted-foreground"> — “{a.thinking}”</span>}
										</div>
									))}
								</div>
							)}
						</>
					)}
					{!state && !error && <p className="text-xs text-muted-foreground">Loading room…</p>}
				</div>
			)}
		</>
	);
}
