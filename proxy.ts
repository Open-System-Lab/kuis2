import { NextResponse, type NextRequest } from "next/server";
import { apiRequestRefusal } from "./src/server/desktop-access.ts";
import { requestHostId } from "./src/server/host-access.ts";
import { isPublicPath } from "./src/server/room-auth.ts";

/** Protects API methods, including SSE and spending/settings routes — plus
 * the openmastery host gate: only login/signup and the guest join surface are
 * public. The one streamed document route keeps its in-handler request
 * policy (exempted from this matcher, as before) to avoid Next's truncated
 * Proxy body clone. */
export function proxy(request: NextRequest) {
	const refusal = apiRequestRefusal(request);
	if (refusal) {
		return NextResponse.json(
			{ error: refusal },
			{ status: 403, headers: { "Cache-Control": "no-store" } },
		);
	}
	const pathname = request.nextUrl.pathname;
	if (isPublicPath(pathname)) return NextResponse.next();
	// Guests need the active-renderer manifest and plugin static assets to
	// draw ```scratch fences in the mirror; only read-only GETs are public.
	const guestRendererRead = request.method === "GET" || request.method === "HEAD";
	if (guestRendererRead && (pathname === "/api/plugins" || /^\/api\/plugins\/[^/]+\/assets\//.test(pathname))) {
		return NextResponse.next();
	}
	const isApi = pathname.startsWith("/api");
	if (!requestHostId(request)) {
		if (isApi) {
			return NextResponse.json({ error: "Host login required" }, { status: 401, headers: { "Cache-Control": "no-store" } });
		}
		// Operator dashboards answer 403 to guests — no redirect, no content, no hint they exist.
		if (pathname === "/admin" || pathname.startsWith("/admin/")) {
			return new NextResponse("Forbidden", { status: 403, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" } });
		}
		const url = request.nextUrl.clone();
		url.pathname = "/login";
		url.search = `next=${encodeURIComponent(pathname + request.nextUrl.search)}`;
		return NextResponse.redirect(url);
	}
	return NextResponse.next();
}

export const config = {
	matcher: ["/((?!_next/|icons/|fonts/|siwc/|worklets/|favicon\\.ico$|manifest\\.webmanifest$|sw\\.js$|offline\\.html$|plugin-loader\\.js$|api/plugins/[^/]+/documents/markdown/?$).*)"],
};
