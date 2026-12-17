"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MessageResponse } from "@/components/ai-elements/message";
import { Reasoning, ReasoningContent, ReasoningTrigger } from "@/components/ai-elements/reasoning";
import { cn } from "@/lib/utils";

interface RoomOption { letter: string; label: string; value: string }
interface GuestQuestion {
	id: number;
	toolCallId: string;
	tool: string;
	kind: "quiz" | "ask" | "explain";
	question: string;
	context?: string;
	mode: "single-select" | "multi-select" | "text";
	multiSelect: boolean;
	options: RoomOption[];
	revealed: boolean;
	explanation?: string;
	correctLetters?: string[];
	correctValues?: string[];
}
interface GuestAnswer { letters: string[]; text: string | null; confidence: number | null; thinking: string | null }
type TranscriptEntry =
	| { t: "msg"; role: "user" | "assistant"; text: string }
	| { t: "thinking"; text?: string; withheld?: boolean }
	| { t: "q"; question: GuestQuestion; myAnswer: GuestAnswer | null };
interface GuestState {
	code: string;
	title: string;
	guests: number;
	activeQuestionId: number | null;
	answeredCount: number;
	transcript: TranscriptEntry[];
}

const CONF_STOPS = [0, 30, 50, 70, 90, 100];

export function GuestRoom({ code, title, joinUrl }: { code: string; title: string; joinUrl: string }) {
	const storageKey = `kuis2_guest_${code}`;
	const [identity, setIdentity] = useState<{ guestId: string; name: string } | null>(null);
	const [name, setName] = useState("");
	const [joinError, setJoinError] = useState("");
	const [joining, setJoining] = useState(false);
	const [state, setState] = useState<GuestState | null>(null);
	const [wsStatus, setWsStatus] = useState<"connecting" | "live" | "offline">("connecting");
	const wsRef = useRef<WebSocket | null>(null);
	// Guest auto-scroll: pin to the newest content while the guest is at/near the
	// bottom; if they deliberately scrolled up, keep their position and offer a
	// jump affordance instead of yanking them down.
	const mainRef = useRef<HTMLElement | null>(null);
	const contentRef = useRef<HTMLDivElement | null>(null);
	const atBottomRef = useRef(true);
	const prevSigRef = useRef<string | null>(null);
	const [showJump, setShowJump] = useState(false);
	const transcript = state?.transcript;
	const transcriptSig = useMemo(() => {
		if (!transcript) return null;
		return transcript.map((e) => e.t === "q"
			? `q${e.question.id}:${e.question.revealed ? 1 : 0}:${e.myAnswer ? 1 : 0}`
			: e.t === "thinking"
				? `t${e.withheld ? "w" : "o"}:${(e.text ?? "").length}`
				: `m${e.role}:${e.text.length}`).join("|");
	}, [transcript]);

	const scrollToBottom = useCallback((smooth = false) => {
		const el = mainRef.current;
		if (!el) return;
		el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
		atBottomRef.current = true;
		setShowJump(false);
	}, []);

	// Late layout (KaTeX, scratchblocks SVG) can grow the content after our
	// first scroll; keep pinned while the guest is at the bottom.
	useEffect(() => {
		const el = mainRef.current;
		const content = contentRef.current;
		if (!el || !content || typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(() => {
			if (atBottomRef.current) el.scrollTop = el.scrollHeight;
		});
		ro.observe(content);
		return () => ro.disconnect();
	}, []);

	useEffect(() => {
		if (transcriptSig === null) return;
		const first = prevSigRef.current === null;
		if (!first && transcriptSig === prevSigRef.current) return;
		prevSigRef.current = transcriptSig;
		if (first || atBottomRef.current) {
			const raf = requestAnimationFrame(() => {
				scrollToBottom(false);
				// Layout may still settle (fonts/KaTeX/SVG) — confirm once more.
				requestAnimationFrame(() => { if (first || atBottomRef.current) scrollToBottom(false); });
			});
			return () => cancelAnimationFrame(raf);
		}
		setShowJump(true);
	}, [transcriptSig, scrollToBottom]);

	useEffect(() => {
		try {
			const raw = localStorage.getItem(storageKey);
			if (raw) {
				const parsed = JSON.parse(raw) as { guestId?: string; name?: string };
				if (parsed.guestId && parsed.name) setIdentity({ guestId: parsed.guestId, name: parsed.name });
			}
		} catch { /* ignore */ }
	}, [storageKey]);

	const fetchState = useCallback(async () => {
		const guestId = identity?.guestId ?? "";
		try {
			const res = await fetch(`/api/room/guest?code=${encodeURIComponent(code)}&guestId=${encodeURIComponent(guestId)}`, { cache: "no-store" });
			if (res.ok) setState(await res.json() as GuestState);
		} catch { /* keep previous */ }
	}, [code, identity?.guestId]);

	useEffect(() => {
		if (!identity) return;
		void fetchState();
		const poll = setInterval(() => void fetchState(), 3000);
		let closed = false;
		let retry: ReturnType<typeof setTimeout> | null = null;
		const connect = () => {
			if (closed) return;
			try {
				const proto = window.location.protocol === "https:" ? "wss" : "ws";
				const ws = new WebSocket(`${proto}://${window.location.host}/ws?code=${encodeURIComponent(code)}&guestId=${encodeURIComponent(identity.guestId)}`);
				wsRef.current = ws;
				ws.onopen = () => setWsStatus("live");
				ws.onmessage = () => void fetchState();
				ws.onclose = () => {
					setWsStatus("offline");
					if (!closed) retry = setTimeout(connect, 1500);
				};
				ws.onerror = () => { try { ws.close(); } catch { /* */ } };
			} catch {
				setWsStatus("offline");
			}
		};
		connect();
		return () => {
			closed = true;
			clearInterval(poll);
			if (retry) clearTimeout(retry);
			try { wsRef.current?.close(); } catch { /* */ }
		};
	}, [identity, fetchState, code]);

	const join = async () => {
		setJoinError("");
		setJoining(true);
		try {
			const res = await fetch("/api/room/join", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ code, name }),
			});
			const body = await res.json().catch(() => ({})) as { guestId?: string; name?: string; error?: string };
			if (!res.ok || !body.guestId) {
				setJoinError(body.error || "Could not join");
				return;
			}
			const id = { guestId: body.guestId, name: body.name || name.trim() };
			try { localStorage.setItem(storageKey, JSON.stringify(id)); } catch { /* ignore */ }
			setIdentity(id);
		} finally {
			setJoining(false);
		}
	};

	if (!identity) {
		return (
			<main className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-10 text-foreground">
				<div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-xl">
					<p className="text-xs font-medium uppercase tracking-[0.2em] text-muted-foreground">Join room</p>
					<div data-testid="join-code" className="tracking-[0.22em] mt-2 font-mono text-5xl font-semibold">{code}</div>
					<p className="mt-2 text-sm text-muted-foreground">{title}</p>
					<label htmlFor="guest-name" className="mt-6 block text-xs font-medium uppercase tracking-wide text-muted-foreground">Your name</label>
					<input
						id="guest-name"
						value={name}
						onChange={(e) => setName(e.target.value)}
						onKeyDown={(e) => { if (e.key === "Enter" && name.trim()) void join(); }}
						maxLength={40}
						placeholder="e.g. Sari"
						autoComplete="off"
						className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2.5 text-base outline-none focus-visible:ring-2"
					/>
					{joinError && <p className="mt-2 text-sm text-red-400" role="alert">{joinError}</p>}
					<button
						type="button"
						onClick={() => void join()}
						disabled={joining || !name.trim()}
						data-testid="join-submit"
						className="mt-4 min-h-11 w-full rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50"
					>
						{joining ? "Joining…" : "Join"}
					</button>
					<p className="mt-3 break-all font-mono text-xs text-muted-foreground">{joinUrl}</p>
				</div>
			</main>
		);
	}

	return (
		<div data-guest-room="" className="flex h-dvh w-full min-w-0 max-w-full flex-col overflow-x-hidden bg-background text-foreground">
			<header className="flex h-15 shrink-0 items-center gap-3 border-b border-border px-3">
				<span data-testid="guest-code" className="rounded-full border border-border px-2.5 py-0.5 font-mono text-xs tracking-[0.18em]">{code}</span>
				<span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{state?.title ?? title}</span>
				<span className="shrink-0 text-xs text-muted-foreground" data-testid="guest-count">{state?.guests ?? 1} here</span>
				<span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-xs uppercase tracking-wide text-muted-foreground" data-testid="guest-name-chip">{identity.name}</span>
			</header>
			<div className="relative min-h-0 flex-1">
				<main
					ref={mainRef}
					data-testid="guest-scroll"
					onScroll={(e) => {
						const el = e.currentTarget;
						const near = el.scrollHeight - el.scrollTop - el.clientHeight <= 80;
						atBottomRef.current = near;
						if (near) setShowJump(false);
					}}
					className="h-full overflow-y-auto"
				>
				<div ref={contentRef} className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6 sm:px-6">
					{!state && <p className="text-sm text-muted-foreground">Loading session…</p>}
					{state?.transcript.map((entry, i) => {
						if (entry.t === "thinking") {
							return <GuestThinking key={`th-${i}`} text={entry.text ?? ""} withheld={entry.withheld === true} />;
						}
						if (entry.t === "msg") {
							if (entry.role === "user") {
								return (
									<div key={i} className="ml-auto max-w-[85%] rounded-lg bg-secondary px-4 py-2.5 text-sm text-secondary-foreground">
										<MessageResponse>{entry.text}</MessageResponse>
									</div>
								);
							}
							return (
								<div key={i} className="text-sm leading-relaxed">
									<MessageResponse>{entry.text}</MessageResponse>
								</div>
							);
						}
						return (
							<GuestQuestionCard
								key={`q-${entry.question.id}`}
								code={code}
								guestId={identity.guestId}
								question={entry.question}
								myAnswer={entry.myAnswer}
								isActive={state.activeQuestionId === entry.question.id}
								onAnswered={fetchState}
							/>
						);
					})}
					{state && state.activeQuestionId === null && (
						<p className="text-sm text-muted-foreground">Waiting for the host to pose a question…</p>
					)}
				</div>
				</main>
				{showJump && (
					<button
						type="button"
						data-testid="guest-new-content"
						onClick={() => scrollToBottom(true)}
						className="absolute bottom-4 left-1/2 z-10 -translate-x-1/2 rounded-full border border-border bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground shadow-lg"
					>
						New question ↓
					</button>
				)}
			</div>
		</div>
	);
}

function GuestThinking({ text, withheld }: { text: string; withheld: boolean }) {
	// Same ll disclosure component/label as the host thread; never open by
	// default on the guest mirror. State is local to this entry. An unrevealed
	// question's own thinking is withheld until the reveal gate opens.
	const [open, setOpen] = useState(false);
	const body = withheld
		? "The agent’s thinking is withheld until the host reveals this question — it may contain the answer."
		: text;
	return (
		<div data-testid="guest-thinking" data-open={open ? "1" : "0"} data-withheld={withheld ? "1" : "0"}>
			<Reasoning open={open} onOpenChange={setOpen} isStreaming={false} className="mb-2">
				<ReasoningTrigger />
				<ReasoningContent>{body}</ReasoningContent>
			</Reasoning>
		</div>
	);
}

function GuestQuestionCard({
	code,
	guestId,
	question,
	myAnswer,
	isActive,
	onAnswered,
}: {
	code: string;
	guestId: string;
	question: GuestQuestion;
	myAnswer: GuestAnswer | null;
	isActive: boolean;
	onAnswered: () => Promise<void>;
}) {
	const [selected, setSelected] = useState<Set<string>>(new Set());
	const [confIdx, setConfIdx] = useState(2);
	const [thinking, setThinking] = useState("");
	const [text, setText] = useState("");
	const [sending, setSending] = useState(false);
	const [error, setError] = useState("");
	const label = useMemo(() => {
		if (question.tool === "probe") return "Probe";
		if (question.tool === "recall") return "Recall";
		if (question.kind === "quiz") return "Check";
		if (question.kind === "explain") return "Explain";
		return "Question";
	}, [question]);

	const interactive = isActive && !question.revealed && !myAnswer;
	const toggle = (letter: string) => {
		setSelected((prev) => {
			if (question.multiSelect) {
				const next = new Set(prev);
				if (next.has(letter)) next.delete(letter); else next.add(letter);
				return next;
			}
			return new Set([letter]);
		});
	};
	const canSubmit = question.mode === "text" ? text.trim().length > 0 : selected.size > 0;

	const submit = async () => {
		if (!canSubmit || sending) return;
		setSending(true);
		setError("");
		try {
			const res = await fetch("/api/room/answer", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					code,
					guestId,
					questionId: question.id,
					letters: [...selected],
					confidence: CONF_STOPS[confIdx],
					thinking,
					text,
				}),
			});
			if (!res.ok) {
				const body = await res.json().catch(() => ({})) as { error?: string };
				setError(body.error || "Could not submit");
			}
			await onAnswered();
		} finally {
			setSending(false);
		}
	};

	const correctSet = new Set(question.correctLetters ?? []);
	const isCorrect = !!myAnswer && correctSet.size > 0 && myAnswer.letters.length === correctSet.size && myAnswer.letters.every((l) => correctSet.has(l));

	return (
		<section data-testid="guest-question" data-question-id={question.id} data-revealed={question.revealed ? "1" : "0"} className="rounded-xl border border-border bg-card p-5">
			<div className="mb-1 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
				<span>{label}</span>
				{question.multiSelect && <span>· select all that apply</span>}
			</div>
			<div className="mb-3 font-medium">
				<MessageResponse>{question.question}</MessageResponse>
			</div>
			{question.context && (
				<div className="mb-3 text-sm text-muted-foreground">
					<MessageResponse>{question.context}</MessageResponse>
				</div>
			)}
			{question.mode === "text" ? (
				interactive ? (
					<textarea
						value={text}
						onChange={(e) => setText(e.target.value)}
						placeholder="Your answer…"
						rows={4}
						className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2"
					/>
				) : null
			) : (
				<div className="flex flex-col gap-2">
					{question.options.map((opt) => {
						const isPicked = selected.has(opt.letter);
						const isMyPick = myAnswer?.letters.includes(opt.letter);
						const isRight = question.revealed && correctSet.has(opt.letter);
						return (
							<button
								key={opt.letter}
								type="button"
								aria-pressed={isPicked}
								aria-disabled={!interactive}
								onClick={() => { if (interactive) toggle(opt.letter); }}
								data-letter={opt.letter}
								data-testid={`option-${opt.letter}`}
								className={cn(
									"flex min-h-12 items-start gap-3 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors",
									interactive ? "cursor-pointer hover:border-foreground/40" : "pointer-events-none opacity-80",
									(isPicked || isMyPick) && "border-primary bg-primary/10",
									isRight && "border-green-500",
								)}
							>
								<span className={cn("mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold", (isPicked || isMyPick) && "border-primary bg-primary text-primary-foreground")}>
									{opt.letter}
								</span>
								<span className="min-w-0 flex-1">
									<MessageResponse>{opt.label}</MessageResponse>
									{question.revealed && isRight && <span className="mt-1 block text-xs font-medium text-green-500">✓ correct</span>}
									{question.revealed && isMyPick && !isRight && <span className="mt-1 block text-xs font-medium text-muted-foreground">your pick</span>}
								</span>
							</button>
						);
					})}
				</div>
			)}

			{interactive && (
				<>
					<div className="mt-4 flex items-center gap-3">
						<span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Confidence</span>
						<input
							type="range"
							min={0}
							max={CONF_STOPS.length - 1}
							step={1}
							value={confIdx}
							onChange={(e) => setConfIdx(Number(e.target.value))}
							aria-label="Confidence"
							className="min-w-0 flex-1"
						/>
						<span className="w-[4ch] text-right font-mono text-sm tabular-nums">{CONF_STOPS[confIdx]}%</span>
					</div>
					<label htmlFor={`thinking-${question.id}`} className="mt-3 block text-xs font-medium uppercase tracking-wide text-muted-foreground">Your thinking</label>
					<textarea
						id={`thinking-${question.id}`}
						value={thinking}
						onChange={(e) => setThinking(e.target.value)}
						placeholder="Optional — why do you think so?"
						rows={2}
						maxLength={600}
						className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2"
					/>
					{error && <p className="mt-2 text-sm text-red-400" role="alert">{error}</p>}
					<button
						type="button"
						onClick={() => void submit()}
						disabled={!canSubmit || sending}
						data-testid="guest-submit"
						className="mt-3 min-h-11 w-full rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50"
					>
						{sending ? "Sending…" : "Submit answer"}
					</button>
				</>
			)}

			{myAnswer && (
				<div data-testid="guest-answered" className="mt-4 rounded-lg border border-border bg-background/60 p-3 text-sm">
					<div className="flex flex-wrap items-center gap-2">
						<span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Your answer</span>
						<span data-testid="my-answer-letters" className="font-mono font-semibold">{myAnswer.letters.length ? myAnswer.letters.join(", ") : (myAnswer.text ?? "—")}</span>
						{myAnswer.confidence !== null && <span className="text-muted-foreground">{myAnswer.confidence}% sure</span>}
						{question.revealed && correctSet.size > 0 && (
							<span className={isCorrect ? "font-medium text-green-500" : "font-medium text-red-400"}>{isCorrect ? "✓ Correct" : "✗ Not quite"}</span>
						)}
					</div>
					{myAnswer.thinking && <p className="mt-1.5 whitespace-pre-wrap text-muted-foreground">“{myAnswer.thinking}”</p>}
					{!question.revealed && <p className="mt-2 text-xs text-muted-foreground">Waiting for the host to reveal…</p>}
				</div>
			)}

			{question.revealed && question.kind !== "quiz" && question.kind !== "explain" && question.explanation && null}
			{question.revealed && question.explanation && (
				<div data-testid="guest-explanation" className="mt-4 rounded-lg border border-green-500/40 bg-green-500/5 p-3 text-sm">
					<div className="mb-1 text-xs font-medium uppercase tracking-wide text-green-500">Explanation</div>
					<div className="leading-relaxed"><MessageResponse>{question.explanation}</MessageResponse></div>
				</div>
			)}
			{question.revealed && !myAnswer && (
				<p className="mt-3 text-xs text-muted-foreground">No answer recorded.</p>
			)}
		</section>
	);
}
