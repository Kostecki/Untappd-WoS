import { beforeEach, describe, expect, it, vi } from "vitest";

// A fresh module per test, so cached and last good values don't leak
beforeEach(() => {
	vi.resetModules();
	vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("cachedOrLastGood", () => {
	it("returns the last good value when a later load fails", async () => {
		const { cachedOrLastGood } = await import("./untappd.server");

		await cachedOrLastGood("key", 0, async () => "fresh", "fallback");
		const value = await cachedOrLastGood(
			"key",
			0,
			() => Promise.reject(new Error("429")),
			"fallback",
		);

		expect(value).toBe("fresh");
	});

	it("returns the fallback when it never loaded", async () => {
		const { cachedOrLastGood } = await import("./untappd.server");

		const value = await cachedOrLastGood(
			"key",
			0,
			() => Promise.reject(new Error("429")),
			"fallback",
		);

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
