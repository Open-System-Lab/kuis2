import { AsyncLocalStorage } from "node:async_hooks";

interface HostContextStore { hostId: string | null }
const storage = new AsyncLocalStorage<HostContextStore>();

export function withHost<T>(hostId: string | null, fn: () => T): T {
	return storage.run({ hostId }, fn);
}

export function currentHostId(): string | null {
	return storage.getStore()?.hostId ?? null;
}
