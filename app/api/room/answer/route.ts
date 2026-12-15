import { NextResponse } from "next/server";
import { submitAnswer } from "@/src/server/rooms";

export async function POST(req: Request) {
	const body = (await req.json().catch(() => ({}))) as {
		code?: unknown; guestId?: unknown; questionId?: unknown; letters?: unknown; confidence?: unknown; thinking?: unknown; text?: unknown;
	};
	if (typeof body.code !== "string" || typeof body.guestId !== "string" || typeof body.questionId !== "number") {
		return NextResponse.json({ error: "code, guestId and questionId are required" }, { status: 400 });
	}
	const res = submitAnswer(body.code, body.guestId, body.questionId, {
		letters: body.letters, confidence: body.confidence, thinking: body.thinking, text: body.text,
	});
	if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
	return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
