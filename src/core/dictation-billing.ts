/**
 * Dictation pricing (owner decision 2026-12-25): dictation is NOT in the
 * free text quota — every dictation minute is paid from the credit ledger.
 * 1 started minute = 2 credits (Rp 380 vs Deepgram Nova-3 ~Rp 78/min cost);
 * round up per started minute, one recording caps at 20 credits (10 min).
 * Single source for the server gate/charge, the recorder's cap and the copy.
 */
export const DICTATION_CREDITS_PER_MINUTE = 2;
export const DICTATION_SESSION_CREDIT_CAP = 20;
export const DICTATION_MIN_CREDITS = DICTATION_CREDITS_PER_MINUTE;
export const DICTATION_SESSION_MAX_MS = (DICTATION_SESSION_CREDIT_CAP / DICTATION_CREDITS_PER_MINUTE) * 60_000;

/** Credits for a recording of `ms`: one started minute = 2 credits, capped. */
export function dictationCreditsForMs(ms: number): number {
	if (!Number.isFinite(ms) || ms <= 0) return 0;
	return Math.min(DICTATION_SESSION_CREDIT_CAP, Math.ceil(ms / 60_000) * DICTATION_CREDITS_PER_MINUTE);
}

/** Longest single recording the host's current balance allows (0 = wall). */
export function dictationAllowanceMs(balance: number): number {
	if (!Number.isFinite(balance) || balance < DICTATION_MIN_CREDITS) return 0;
	const minutes = Math.min(
		DICTATION_SESSION_CREDIT_CAP / DICTATION_CREDITS_PER_MINUTE,
		Math.floor(balance / DICTATION_CREDITS_PER_MINUTE),
	);
	return minutes * 60_000;
}

export interface DictationCopy {
	control: string;
	recording: string;
	stop: string;
	cost: string;
	used: (credits: number) => string;
	wallTitle: string;
	wallBody: string;
}

export const DICTATION_COPY_ID: DictationCopy = {
	control: "Dictation",
	recording: "Mendengarkan…",
	stop: "Selesai",
	cost: "1 menit = 2 kredit",
	used: (credits) => `Kredit AI terpakai: ${credits}`,
	wallTitle: "Kredit Anda habis",
	wallBody: "Isi kredit untuk memakai Dictation.",
};

export const DICTATION_COPY_EN: DictationCopy = {
	control: "Dictation",
	recording: "Listening…",
	stop: "Done",
	cost: "1 minute = 2 credits",
	used: (credits) => `AI credits used: ${credits}`,
	wallTitle: "You're out of credits",
	wallBody: "Top up credits to use Dictation.",
};

export const DICTATION_COPY = DICTATION_COPY_ID;

export function dictationWallText(copy: DictationCopy = DICTATION_COPY_ID): string {
	return `${copy.wallTitle}. ${copy.wallBody}`;
}
