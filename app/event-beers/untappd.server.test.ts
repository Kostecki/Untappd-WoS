import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTempDataDir } from "~/temporary-venues/test/data-dir";

beforeEach(() => {
	vi.spyOn(console, "error").mockImplementation(() => {});
});

const fail = () => Promise.reject(new Error("429"));

describe("cachedOrLastGood", () => {
	// Also reloads modules per test, so cached values don't leak
	useTempDataDir();

	it("returns the last good value when a later load fails", async () => {
		const { cachedOrLastGood } = await import("./untappd.server");

		await cachedOrLastGood("key", 0, async () => ({ name: "fresh" }), null);
		const value = await cachedOrLastGood("key", 0, fail, null);

		expect(value).toEqual({ name: "fresh" });
	});

	it("keeps the last good value across a restart", async () => {
		const first = await import("./untappd.server");
		await first.cachedOrLastGood("1:list:7", 0, async () => [1, 2], []);

		vi.resetModules();
		const restarted = await import("./untappd.server");
		const value = await restarted.cachedOrLastGood("1:list:7", 0, fail, []);

		expect(value).toEqual([1, 2]);
	});

	it("returns the fallback when it never loaded", async () => {
		const { cachedOrLastGood } = await import("./untappd.server");

		const value = await cachedOrLastGood("key", 0, fail, "fallback");

		expect(value).toBe("fallback");
	});

	it("logs out on an invalid token", async () => {
		const { cachedOrLastGood } = await import("./untappd.server");
		const { UntappdError } = await import("~/untappd/client.server");

		const result = cachedOrLastGood(
			"key",
			0,
			() => Promise.reject(new UntappdError("invalid_token", 401, "/x")),
			null,
		);

		await expect(result).rejects.toMatchObject({ status: 302 });
	});
});
