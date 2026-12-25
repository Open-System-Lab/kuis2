/** PR #62's single custom endpoint: discover/manual connect, offline pins,
 * and disconnect. Host boundaries and mutations live behind the server barrel.
 * Provider config is admin-only (same gate as /api/keys; non-admin hosts 403). */
import { customProviderGet, customProviderMutation, isAdminHost, requestHostId } from "@/src/server";

export const dynamic = "force-dynamic";

const adminOnly = () => Response.json({ error: "Admin only" }, { status: 403 });

export function GET(request: Request): Response {
	if (!isAdminHost(requestHostId(request))) return adminOnly();
	return customProviderGet(request);
}

export async function POST(request: Request): Promise<Response> {
	if (!isAdminHost(requestHostId(request))) return adminOnly();
	return customProviderMutation(request);
}

export const PATCH = POST;
export const DELETE = POST;
