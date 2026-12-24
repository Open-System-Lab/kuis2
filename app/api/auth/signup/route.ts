import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Password signup is gone — Google-only (/api/auth/google). Answers 410. */
export async function POST() {
	return NextResponse.json({ error: "Gone" }, { status: 410, headers: { "Cache-Control": "no-store" } });
}
