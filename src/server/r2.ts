/** Cloudflare R2 (S3 API) client — server-only, zero dependencies.
 *  Private bucket, SigV4 signed requests made server-side: the browser never
 *  sees credentials or bucket URLs and no presigned URLs exist. Env:
 *    S3_ENDPOINT, S3_BUCKET, S3_REGION (default auto),
 *    S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_PREFIX (default openmastery)
 */
import { createHash, createHmac } from "node:crypto";

export interface R2Config {
	endpoint: string;
	bucket: string;
	region: string;
	accessKeyId: string;
	secretAccessKey: string;
	prefix: string;
}

export function r2Config(env: NodeJS.ProcessEnv = process.env): R2Config | null {
	const endpoint = env.S3_ENDPOINT?.trim().replace(/\/+$/, "");
	const bucket = env.S3_BUCKET?.trim();
	const accessKeyId = env.S3_ACCESS_KEY_ID?.trim();
	const secretAccessKey = env.S3_SECRET_ACCESS_KEY?.trim();
	if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
	return {
		endpoint,
		bucket,
		region: env.S3_REGION?.trim() || "auto",
		accessKeyId,
		secretAccessKey,
		prefix: (env.S3_PREFIX?.trim() || "").replace(/^\/+|\/+$/g, ""),
	};
}

function sha256Hex(data: string | Uint8Array): string {
	return createHash("sha256").update(data).digest("hex");
}

function hmac(key: string | Buffer, data: string): Buffer {
	return createHmac("sha256", key).update(data).digest();
}

function encodeKey(key: string): string {
	return key.split("/").map((segment) => encodeURIComponent(segment)).join("/");
}

function amzDate(now: Date): string {
	return now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

/** Sign and send one S3 request (path-style: <endpoint>/<bucket>/<key>). */
export async function r2Request(
	method: "GET" | "PUT" | "DELETE" | "HEAD",
	key: string,
	options: { body?: Uint8Array; contentType?: string; config?: R2Config | null; now?: Date } = {},
): Promise<Response> {
	const cfg = options.config === undefined ? r2Config() : options.config;
	if (!cfg) throw new Error("Object storage is not configured (S3_ENDPOINT/S3_BUCKET/S3_ACCESS_KEY_ID/S3_SECRET_ACCESS_KEY)");
	const body = options.body ?? new Uint8Array(0);
	const now = options.now ?? new Date();
	const dateTime = amzDate(now);
	const date = dateTime.slice(0, 8);
	const url = new URL(`${cfg.endpoint}/${encodeURIComponent(cfg.bucket)}/${encodeKey(key)}`);
	const payloadHash = sha256Hex(body);
	const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
	const canonicalHeaders = `host:${url.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${dateTime}\n`;
	const canonicalRequest = [method, url.pathname, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
	const scope = `${date}/${cfg.region}/s3/aws4_request`;
	const stringToSign = ["AWS4-HMAC-SHA256", dateTime, scope, sha256Hex(canonicalRequest)].join("\n");
	const signingKey = hmac(hmac(hmac(hmac(`AWS4${cfg.secretAccessKey}`, date), cfg.region), "s3"), "aws4_request");
	const signature = createHmac("sha256", signingKey).update(stringToSign).digest("hex");
	const authorization = `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
	const headers: Record<string, string> = {
		Authorization: authorization,
		"x-amz-content-sha256": payloadHash,
		"x-amz-date": dateTime,
	};
	if (options.contentType) headers["content-type"] = options.contentType;
	return fetch(url, { method, headers, body: method === "GET" || method === "HEAD" ? undefined : (body as unknown as BodyInit) });
}

export async function r2Put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
	const res = await r2Request("PUT", key, { body: bytes, contentType });
	if (!res.ok) {
		// Never include the response body verbatim: it may echo request details.
		throw new Error(`Object storage PUT failed (${res.status})`);
	}
	await res.arrayBuffer().catch(() => undefined);
}

export async function r2Get(key: string): Promise<Response> {
	return r2Request("GET", key);
}

export async function r2Delete(key: string): Promise<void> {
	try {
		const res = await r2Request("DELETE", key);
		await res.arrayBuffer().catch(() => undefined);
	} catch { /* best-effort cleanup */ }
}
