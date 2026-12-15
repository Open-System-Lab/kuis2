"use client";

/**
 * The live-room panel is only the things the chat cannot show: the room code,
 * the join URL, who has joined, and the answered / mean-confidence summary.
 * The question itself (text, options, counts, explanation, resolve controls)
 * lives once, in the chat's HostQuestionDock — never render it twice.
 */
import { useCallback, useEffect, useState } from "react";

interface HostState {
	code: string;
	joinUrl: string;
	guests: { id: string; name: string }[];
	answeredCount: number;
	meanConfidence: number | null;
}

export function RoomPanel({ chatId }: { chatId: string }) {
	const [open, setOpen] = useState(true);
	const [code, setCode] = useState<string | null>(null);
	const [state, setState] = useState<HostState | null>(null);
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

	const copy = async () => {
		if (!state) return;
		try {
			await navigator.clipboard.writeText(state.joinUrl);
			setCopied(true);
			setTimeout(() => setCopied(false), 1500);
		} catch { /* ignore */ }
	};

	const total = state?.guests.length ?? 0;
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
							<div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
								<span data-testid="room-answered">{state.answeredCount} / {total} answered</span>
								<span>mean confidence {state.meanConfidence === null ? "—" : `${state.meanConfidence}%`}</span>
							</div>
						</>
					)}
					{!state && !error && <p className="text-xs text-muted-foreground">Loading room…</p>}
				</div>
			)}
		</>
	);
}
