import { describe, expect, it } from "vitest";
import type { SessionUser } from "~/auth/auth.server";
import { useTempDataDir } from "~/temporary-venues/test/data-dir";

const me = { id: 1, userName: "Me", accessToken: "token" } as SessionUser;

const listItem = (bid: number, hasHad = false) =>
	({
		beer: {
			bid,
			beer_name: `Beer ${bid}`,
			beer_slug: `beer-${bid}`,
			beer_label: "",
			beer_style: "IPA",
			beer_abv: 6,
			has_had: hasHad,
		},
		brewery: { brewery_id: 10, brewery_name: "Brewery" },
	}) as unknown as ListViewResponse["items"][number];

const anna = { uid: 11, userName: "anna", failed: false };
const bo = { uid: 12, userName: "bo", failed: false };

const storePerson = async (
	{ uid, userName }: { uid: number; userName: string },
	bids: number[],
	complete = true,
) => {
	const { writePerson } = await import("./store.server");
	await writePerson({
		uid,
		userName,
		bids,
		complete,
		nextOffset: bids.length,
		totalCount: bids.length,
		newestCheckinAt: 0,
		syncedAt: 0,
	});
};

describe("getHadMatrix", () => {
	useTempDataDir();

	it("fills in who had what from the stored beers, you from the list", async () => {
		await storePerson(anna, [1]);
		await storePerson(bo, [3, 999]);
		const { getHadMatrix } = await import("./had.server");

		const matrix = await getHadMatrix(
			me,
			[listItem(1), listItem(2), listItem(3, true)],
			[anna, bo],
		);

		expect(matrix.people).toEqual(["Me", "anna", "bo"]);
		const byBid = Object.fromEntries(matrix.beers.map((b) => [b.bid, b]));
		expect(byBid[1].had).toEqual({ Me: false, anna: true, bo: false });
		expect(byBid[2].had).toEqual({ Me: false, anna: false, bo: false });
		expect(byBid[3].had).toEqual({ Me: true, anna: false, bo: true });
	});

	it("sorts beers new to everyone first, then by how many have had them", async () => {
		await storePerson(anna, [1, 2]);
		await storePerson(bo, [1]);
		const { getHadMatrix } = await import("./had.server");

		const matrix = await getHadMatrix(
			me,
			[listItem(1), listItem(2), listItem(3)],
			[anna, bo],
		);

		expect(matrix.beers.map((beer) => [beer.bid, beer.hadCount])).toEqual([
			[3, 0],
			[2, 1],
			[1, 2],
		]);
	});

	it("marks beers not found yet as pending while someone is still loading", async () => {
		await storePerson(anna, [1], false);
		const { getHadMatrix } = await import("./had.server");

		const matrix = await getHadMatrix(
			me,
			[listItem(1), listItem(2)],
			[anna, { uid: 13, userName: "cy", failed: false }],
		);

		const byBid = Object.fromEntries(matrix.beers.map((b) => [b.bid, b]));
		expect(byBid[1].had).toEqual({ Me: false, anna: true, cy: "pending" });
		expect(byBid[2].had).toEqual({
			Me: false,
			anna: "pending",
			cy: "pending",
		});
		expect(byBid[2].pendingCount).toBe(2);
		expect(byBid[2].newToEveryone).toBe(false);
	});

	it("calls a beer new to everyone only once everyone is fully loaded", async () => {
		await storePerson(anna, [1]);
		const { getHadMatrix } = await import("./had.server");

		const matrix = await getHadMatrix(me, [listItem(1), listItem(2)], [anna]);

		const byBid = Object.fromEntries(matrix.beers.map((b) => [b.bid, b]));
		expect(byBid[1].newToEveryone).toBe(false);
		expect(byBid[2].newToEveryone).toBe(true);
	});

	it("marks beers unknown for someone whose beers couldn't be loaded", async () => {
		await storePerson(anna, [1], false);
		await storePerson(bo, [2]);
		const { getHadMatrix } = await import("./had.server");

		const matrix = await getHadMatrix(
			me,
			[listItem(1), listItem(2), listItem(3)],
			[
				{ ...anna, failed: true },
				// A failed refresh still has everything loaded before
				{ ...bo, failed: true },
				{ uid: null, userName: "nobody", failed: true },
			],
		);

		const byBid = Object.fromEntries(matrix.beers.map((b) => [b.bid, b]));
		expect(byBid[1].had).toEqual({
			Me: false,
			anna: true,
			bo: false,
			nobody: null,
		});
		expect(byBid[3].had).toEqual({
			Me: false,
			anna: null,
			bo: false,
			nobody: null,
		});
		expect(byBid[3].unknownCount).toBe(2);
	});
});
