import { describe, expect, it, vi } from "vitest";
import { useTempDataDir } from "~/temporary-venues/test/data-dir";
import { mockFetch } from "~/untappd/test/fetch-mock";

const anna = { uid: 11, userName: "anna" };
const ghost = { uid: 66, userName: "ghost" };
const secret = { uid: 99, userName: "secret" };

const day = 24 * 60 * 60 * 1000;
const base = Date.parse("2026-01-01T00:00:00Z");

/** A user's distinct beers, newest first: bid n was last checked in on day n */
const beersOf = (count: number) =>
	Array.from({ length: count }, (_, i) => count - i);

const respondWithBeers =
	(getBids: () => number[]) =>
	({ url }: { url: URL }) => {
		const bids = getBids();
		const offset = Number(url.searchParams.get("offset") ?? 0);
		return {
			total_count: bids.length,
			beers: {
				items: bids.slice(offset, offset + 25).map((bid) => ({
					beer: { bid },
					recent_created_at: new Date(base + bid * day).toUTCString(),
				})),
			},
		};
	};

const load = async () => {
	const sync = await import("./sync.server");
	const store = await import("./store.server");
	vi.spyOn(sync.timing, "sleep").mockResolvedValue(undefined);
	return { ...sync, ...store };
};

describe("startSync", () => {
	useTempDataDir();

	it("loads every page of a new person and stores it", async () => {
		const calls = mockFetch(respondWithBeers(() => beersOf(60)));
		const { startSync, syncIdle, readPerson, getSyncStatus } = await load();

		await startSync("token", [anna]);
		await syncIdle();

		const person = await readPerson(anna.uid);
		expect(person?.complete).toBe(true);
		expect(person?.bids).toHaveLength(60);
		expect(person?.newestCheckinAt).toBe(base + 60 * day);
		expect(calls.map(({ url }) => url.searchParams.get("offset"))).toEqual([
			null,
			"25",
			"50",
		]);
		expect(getSyncStatus(anna.uid)).toEqual({ state: "done" });
	});

	it("refreshes only until it reaches beers it has seen", async () => {
		let bids = beersOf(60);
		const calls = mockFetch(respondWithBeers(() => bids));
		const { startSync, syncIdle, readPerson, timing } = await load();
		await startSync("token", [anna]);
		await syncIdle();

		// Two new beers later, past the freshness window
		bids = [62, 61, ...bids];
		vi.spyOn(timing, "now").mockReturnValue(Date.now() + day);
		calls.length = 0;
		await startSync("token", [anna]);
		await syncIdle();

		expect(calls).toHaveLength(1);
		const person = await readPerson(anna.uid);
		expect(person?.bids).toEqual(expect.arrayContaining([61, 62]));
		expect(person?.bids).toHaveLength(62);
		expect(person?.newestCheckinAt).toBe(base + 62 * day);
	});

	it("doesn't call Untappd for someone synced a moment ago", async () => {
		const calls = mockFetch(respondWithBeers(() => beersOf(3)));
		const { startSync, syncIdle } = await load();
		await startSync("token", [anna]);
		await syncIdle();

		await startSync("token", [anna]);
		await syncIdle();

		expect(calls).toHaveLength(1);
	});

	it("keeps someone's beers under their id when they change their name", async () => {
		mockFetch(respondWithBeers(() => beersOf(3)));
		const { startSync, syncIdle, readPerson, timing } = await load();
		await startSync("token", [anna]);
		await syncIdle();

		vi.spyOn(timing, "now").mockReturnValue(Date.now() + day);
		await startSync("token", [{ uid: anna.uid, userName: "anna_renamed" }]);
		await syncIdle();

		const person = await readPerson(anna.uid);
		expect(person?.userName).toBe("anna_renamed");
		expect(person?.bids).toHaveLength(3);
	});

	it("waits out the rate limit and continues where it stopped", async () => {
		let rateLimited = true;
		const respond = respondWithBeers(() => beersOf(40));
		const calls = mockFetch((call) => {
			if (call.url.searchParams.get("offset") === "25" && rateLimited) {
				rateLimited = false;
				return new Response("{}", { status: 429 });
			}
			return respond(call);
		});
		const { startSync, syncIdle, readPerson, timing } = await load();

		await startSync("token", [anna]);
		await syncIdle();

		expect(timing.sleep).toHaveBeenCalledTimes(1);
		expect(calls.map(({ url }) => url.searchParams.get("offset"))).toEqual([
			null,
			"25",
			"25",
		]);
		expect((await readPerson(anna.uid))?.bids).toHaveLength(40);
	});

	it("resumes an interrupted first load from the stored offset", async () => {
		const calls = mockFetch(respondWithBeers(() => beersOf(40)));
		const { startSync, syncIdle, readPerson, writePerson } = await load();
		await writePerson({
			...anna,
			bids: beersOf(40).slice(0, 25),
			complete: false,
			nextOffset: 25,
			totalCount: 40,
			newestCheckinAt: base + 40 * day,
			syncedAt: 0,
		});

		await startSync("token", [anna]);
		await syncIdle();

		expect(calls.map(({ url }) => url.searchParams.get("offset"))).toEqual([
			"25",
		]);
		const person = await readPerson(anna.uid);
		expect(person?.complete).toBe(true);
		expect(person?.bids).toHaveLength(40);
	});

	it("reports private profiles and goes on with the others", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		const respond = respondWithBeers(() => beersOf(3));
		mockFetch((call) =>
			call.url.pathname.endsWith("/ghost")
				? new Response("{}", { status: 404 })
				: respond(call),
		);
		const { startSync, syncIdle, getSyncStatus, readPerson } = await load();

		await startSync("token", [ghost, anna]);
		await syncIdle();

		expect(getSyncStatus(ghost.uid)).toMatchObject({
			state: "error",
			message: "Private profile",
		});
		expect((await readPerson(anna.uid))?.complete).toBe(true);
	});

	it("doesn't retry a failed person on every reload, only when forced", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		const calls = mockFetch(
			() =>
				new Response('{"meta":{"error_detail":"This user is private."}}', {
					status: 404,
				}),
		);
		const { startSync, syncIdle, getSyncStatus } = await load();

		await startSync("token", [secret]);
		await syncIdle();
		await startSync("token", [secret]);
		await syncIdle();

		expect(calls).toHaveLength(1);
		expect(getSyncStatus(secret.uid)).toMatchObject({
			state: "error",
			message: "Private profile",
		});

		await startSync("token", [secret], { force: true });
		await syncIdle();
		expect(calls).toHaveLength(2);
	});
});
