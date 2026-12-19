import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "~/auth/auth.server";
import { mockFetch } from "~/untappd/test/fetch-mock";

const me = { id: 1, userName: "Me", accessToken: "token" } as SessionUser;
const friends = [
	{ uid: 11, user_name: "Anna", first_name: "Anna", last_name: "Berg" },
];

// A fresh module per test, so its cached ids don't leak between tests
beforeEach(() => {
	vi.resetModules();
});

describe("resolvePeople", () => {
	it("takes friends' ids from the friends list and looks up the rest", async () => {
		const calls = mockFetch(({ url }) =>
			url.pathname.endsWith("/stranger")
				? { user: { uid: 77, first_name: "Sam", last_name: "" } }
				: new Response("{}", { status: 404 }),
		);
		const { resolvePeople } = await import("./people.server");

		const people = await resolvePeople(
			me,
			["anna", "stranger", "ghost"],
			friends,
		);

		expect(people).toEqual([
			{ userName: "anna", uid: 11, name: "Anna Berg" },
			{ userName: "stranger", uid: 77, name: "Sam" },
			{ userName: "ghost", uid: null },
		]);
		expect(calls.map(({ url }) => url.pathname)).toEqual([
			"/v4/user/info/stranger",
			"/v4/user/info/ghost",
		]);
	});

	it("marks a failed lookup to retry instead of calling the user unknown", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		let rateLimited = true;
		const calls = mockFetch(() =>
			rateLimited ? new Response("{}", { status: 429 }) : { user: { uid: 77 } },
		);
		const { resolvePeople } = await import("./people.server");

		const first = await resolvePeople(me, ["stranger"], []);
		rateLimited = false;
		const second = await resolvePeople(me, ["stranger"], []);

		expect(first).toEqual([
			{ userName: "stranger", uid: null, lookupFailed: true },
		]);
		expect(second).toEqual([
			{ userName: "stranger", uid: 77, name: undefined },
		]);
		expect(calls).toHaveLength(2);
	});

	it("caches looked-up ids", async () => {
		const calls = mockFetch(() => ({ user: { uid: 77 } }));
		const { resolvePeople } = await import("./people.server");

		await resolvePeople(me, ["stranger"], []);
		await resolvePeople(me, ["Stranger"], []);

		expect(calls).toHaveLength(1);
	});

	it("skips yourself, empty names and duplicates", async () => {
		mockFetch(() => ({ user: { uid: 77 } }));
		const { resolvePeople } = await import("./people.server");

		const people = await resolvePeople(
			me,
			["me", "anna", "ANNA", " "],
			friends,
		);

		expect(people).toEqual([{ userName: "anna", uid: 11, name: "Anna Berg" }]);
	});
});

describe("normalizeUserNames", () => {
	it("trims and drops empty names and case-insensitive duplicates", async () => {
		const { normalizeUserNames } = await import("./people.server");

		expect(normalizeUserNames([" anna ", "", "Bo", "bo", "Anna"])).toEqual([
			"anna",
			"Bo",
		]);
	});
});
