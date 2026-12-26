import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kuis2-uploads-"));
process.env.LH_DATA_DIR = tmp;
process.env.KUIS2_DB_PATH = path.join(tmp, "rooms.db");
process.env.S3_ENDPOINT = "https://s3.test";
process.env.S3_BUCKET = "openmastery-test";
process.env.S3_REGION = "auto";
process.env.S3_ACCESS_KEY_ID = "AKIATEST";
process.env.S3_SECRET_ACCESS_KEY = "secret-test";
process.env.S3_PREFIX = "openmastery";
process.env.UPLOAD_MAX_BYTES = "1024";

const objects = new Map<string, Uint8Array>();
const s3Calls: { method: string; path: string; auth: string }[] = [];
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
	const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
	const method = init?.method ?? "GET";
	const headers = new Headers(init?.headers);
	s3Calls.push({ method, path: url.pathname, auth: headers.get("authorization") ?? "" });
	if (!url.host.endsWith("s3.test")) throw new Error(`unexpected fetch ${url.href}`);
	if (method === "PUT") {
		objects.set(url.pathname, new Uint8Array(init?.body as Uint8Array));
		return new Response(null, { status: 200 });
	}
	if (method === "GET") {
		const body = objects.get(url.pathname);
		return body ? new Response(body as unknown as BodyInit, { status: 200 }) : new Response("nope", { status: 404 });
	}
	if (method === "DELETE") {
		objects.delete(url.pathname);
		return new Response(null, { status: 204 });
	}
	return new Response(null, { status: 405 });
}) as typeof fetch;

const { resolveGoogleHost } = await import("../src/server/rooms.ts");
const { makeHostCookieValue } = await import("../src/server/room-auth.ts");
const { createUpload, getUploadForHost, readUploadBytes, sweepExpiredUploads, MAX_UPLOAD_BYTES } = await import("../src/server/uploads.ts");
const { runHostFileScope } = await import("../src/agent/tools/file-access.ts");
const { readUploadSource } = await import("../src/agent/tools/fs-shared.ts");
const uploadRoute = await import("../app/api/uploads/route.ts");
const uploadGetRoute = await import("../app/api/uploads/[id]/route.ts");

function makeHost(email: string): { id: string; cookie: string } {
	const res = resolveGoogleHost({ googleSub: `sub-${email}`, email });
	assert.equal(res.ok, true);
	const id = res.ok ? res.host.id : "";
	return { id, cookie: `kuis2_host=${makeHostCookieValue(id)}` };
}
const A = makeHost("a@example.test");
const B = makeHost("b@example.test");

test("upload route: signed-in host uploads to R2 under its own uuid key; no presigned URL", async () => {
	const form = new FormData();
	form.append("file", new File(["hello world"], "notes.md", { type: "text/markdown" }));
	const req = new Request("https://openmastery.app/api/uploads", { method: "POST", body: form, headers: { cookie: A.cookie } });
	const res = await uploadRoute.POST(req);
	assert.equal(res.status, 200);
	const body = await res.json() as { upload: { id: string; path: string; size: number } };
	assert.match(body.upload.path, /^\/uploads\/[0-9a-f-]{36}\/notes\.md$/);
	assert.equal(body.upload.size, 11);
	assert.equal(JSON.stringify(body).includes("http"), false, "no bucket or presigned URL leaks");
	const put = s3Calls.find((c) => c.method === "PUT");
	assert.ok(put, "R2 PUT happened");
	assert.match(put!.path, new RegExp(`^/openmastery-test/openmastery/users/${A.id}/uploads/${body.upload.id}/notes\\.md$`));
	assert.match(put!.auth, /^AWS4-HMAC-SHA256 Credential=AKIATEST\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
});

test("upload route: unauthenticated 401, disallowed extension 415, oversize 413 before any R2 write", async () => {
	const savedHost = process.env.KUIS2_TEST_HOST;
	process.env.KUIS2_TEST_HOST = "0";
	try {
		const noAuth = await uploadRoute.POST(new Request("https://openmastery.app/api/uploads", { method: "POST", body: new FormData() }));
		assert.equal(noAuth.status, 401);
	} finally { process.env.KUIS2_TEST_HOST = savedHost; }
	const bad = new FormData();
	bad.append("file", new File(["MZ"], "evil.exe", { type: "application/octet-stream" }));
	const badRes = await uploadRoute.POST(new Request("https://openmastery.app/api/uploads", { method: "POST", body: bad, headers: { cookie: A.cookie } }));
	assert.equal(badRes.status, 415);
	const before = s3Calls.length;
	const big = new FormData();
	big.append("file", new File([new Uint8Array(MAX_UPLOAD_BYTES + 1)], "big.txt", { type: "text/plain" }));
	const bigRes = await uploadRoute.POST(new Request("https://openmastery.app/api/uploads", { method: "POST", body: big, headers: { cookie: A.cookie } }));
	assert.equal(bigRes.status, 413);
	assert.equal(s3Calls.length, before, "rejected upload never reaches R2");
});

test("cross-host: B cannot download A's upload (404), A can", async () => {
	const rec = await createUpload(A.id, { name: "secret.txt", bytes: Buffer.from("alpha secret") });
	const getA = await uploadGetRoute.GET(new Request(`https://openmastery.app/api/uploads/${rec.id}`, { headers: { cookie: A.cookie } }), { params: Promise.resolve({ id: rec.id }) });
	assert.equal(getA.status, 200);
	assert.equal(getA.headers.get("x-content-type-options"), "nosniff");
	assert.match(getA.headers.get("content-disposition") ?? "", /^attachment;/);
	assert.equal(await getA.text(), "alpha secret");
	const getB = await uploadGetRoute.GET(new Request(`https://openmastery.app/api/uploads/${rec.id}`, { headers: { cookie: B.cookie } }), { params: Promise.resolve({ id: rec.id }) });
	assert.equal(getB.status, 404);
	assert.equal(getUploadForHost(B.id, rec.id), null);
});

test("agent read seam only opens uploads inside the owning host's file scope", async () => {
	const rec = await createUpload(A.id, { name: "doc.txt", bytes: Buffer.from("host A doc") });
	await assert.rejects(() => readUploadSource(rec.id), /host file scope/);
	const rootA = path.join(tmp, "users", A.id);
	const rootB = path.join(tmp, "users", B.id);
	fs.mkdirSync(rootA, { recursive: true });
	fs.mkdirSync(rootB, { recursive: true });
	const bytes = await runHostFileScope({ hostId: A.id, root: rootA }, () => readUploadSource(rec.id));
	assert.equal(Buffer.from(bytes.bytes).toString(), "host A doc");
	await assert.rejects(() => runHostFileScope({ hostId: B.id, root: rootB }, () => readUploadSource(rec.id)), /Upload not found/);
	assert.equal(Buffer.from(await readUploadBytes(rec)).toString(), "host A doc");
});

test("uploads are deleted from R2 + table 24 h after upload", async () => {
	const rec = await createUpload(A.id, { name: "old.txt", bytes: Buffer.from("stale") });
	assert.equal(await sweepExpiredUploads(Date.now() - 1000), 0, "fresh uploads survive");
	const cutoff = Date.now() + 25 * 3600 * 1000;
	await sweepExpiredUploads(cutoff);
	assert.equal(getUploadForHost(A.id, rec.id), null);
	assert.equal([...objects.keys()].some((k) => k.endsWith("/old.txt")), false, "R2 object removed");
});
