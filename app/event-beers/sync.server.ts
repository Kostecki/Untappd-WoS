import { getUserBeersPage } from "~/untappd/api.server";
import { isInvalidToken, UntappdError } from "~/untappd/client.server";
import { type PersonBeers, readPerson, writePerson } from "./store.server";

/** Someone to sync: the id names their file, the name is what the API takes */
interface SyncPerson {
	uid: number;
	userName: string;
}

const pageSize = 25;

/** A person synced (or failed) this recently isn't tried again */
const freshForMs = 10 * 60 * 1000;

// Untappd allows bursts of about 120 calls, then answers 429 with a
// Retry-After of about two minutes (the client doesn't expose the header)
const rateLimitWaitMs = 2 * 60 * 1000;
const maxRateLimitWaits = 10;

type SyncStatus =
	| { state: "queued" }
	| { state: "loading"; loaded: number; total: number }
	| { state: "waiting"; loaded: number; total: number; until: number }
	| { state: "done" }
	| { state: "error"; message: string; at: number };

/** Per user id */
const statuses = new Map<number, SyncStatus>();

// One sync at a time: they share the account's rate limit
let queue: Promise<unknown> = Promise.resolve();

const timing = {
	sleep: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
	now: () => Date.now(),
};

const errorMessage = (error: unknown) => {
	if (isInvalidToken(error)) return "Your Untappd login expired; log in again";
	// The user exists (we have their id), so a 404 means their beers are hidden
	if (error instanceof UntappdError && error.status === 404) {
		return "Private profile";
	}
	return "Couldn't load their beers";
};

const isRateLimited = (error: unknown) =>
	error instanceof UntappdError && error.status === 429;

/** Loads all of a person's beers, or only what's new since the last sync */
const syncPerson = async (
	accessToken: string,
	{ uid, userName }: SyncPerson,
) => {
	const key = uid;
	const stored = await readPerson(uid);
	const person: PersonBeers = stored ?? {
		uid,
		userName,
		bids: [],
		complete: false,
		nextOffset: 0,
		totalCount: 0,
		newestCheckinAt: 0,
		syncedAt: 0,
	};
	const bids = new Set(person.bids);
	const refreshing = person.complete;
	// A refresh stops at the first beer whose latest check-in it has already
	// seen: every beer after it is older, whether the list is sorted by first
	// or by latest check-in (latest is never before first)
	const seenUntil = person.newestCheckinAt;
	let newest = person.newestCheckinAt;
	let offset = refreshing ? 0 : person.nextOffset;
	let waits = 0;

	const save = async (changes: Partial<PersonBeers>) => {
		Object.assign(person, changes, { userName, bids: [...bids] });
		await writePerson(person);
	};

	while (true) {
		statuses.set(key, {
			state: "loading",
			loaded: bids.size,
			total: person.totalCount,
		});

		let page: Awaited<ReturnType<typeof getUserBeersPage>>;
		try {
			page = await getUserBeersPage(accessToken, userName, offset);
		} catch (error) {
			if (isRateLimited(error) && waits < maxRateLimitWaits) {
				waits++;
				statuses.set(key, {
					state: "waiting",
					loaded: bids.size,
					total: person.totalCount,
					until: timing.now() + rateLimitWaitMs,
				});
				await timing.sleep(rateLimitWaitMs);
				continue;
			}
			throw error;
		}

		for (const beer of page.beers) {
			bids.add(beer.bid);
			newest = Math.max(newest, beer.recentAt || 0);
		}
		offset += page.beers.length;

		const lastPage = page.beers.length < pageSize || offset >= page.totalCount;
		const caughtUp =
			refreshing && page.beers.some((beer) => beer.recentAt <= seenUntil);

		if (lastPage || caughtUp) {
			await save({
				complete: true,
				nextOffset: offset,
				totalCount: page.totalCount,
				newestCheckinAt: newest,
				syncedAt: timing.now(),
			});
			return;
		}

		if (!refreshing) {
			// Saved per page so an interrupted first load continues from here.
			// Beers checked in during the load land on top with a later date, so
			// the next refresh picks them up.
			await save({
				nextOffset: offset,
				totalCount: page.totalCount,
				newestCheckinAt: newest,
			});
		}
	}
};

/**
 * Starts syncing each person who isn't fresh, in the background; returns at
 * once. Someone already queued or syncing is skipped, and so is someone whose
 * sync failed recently unless `force` is set.
 */
const startSync = async (
	accessToken: string,
	people: SyncPerson[],
	{ force = false } = {},
) => {
	for (const person of people) {
		const key = person.uid;
		const status = statuses.get(key);
		if (
			status?.state === "queued" ||
			status?.state === "loading" ||
			status?.state === "waiting"
		) {
			continue;
		}
		if (
			!force &&
			status?.state === "error" &&
			timing.now() - status.at < freshForMs
		) {
			continue;
		}

		const stored = await readPerson(person.uid);
		if (
			!force &&
			stored?.complete &&
			timing.now() - stored.syncedAt < freshForMs
		) {
			statuses.set(key, { state: "done" });
			continue;
		}

		statuses.set(key, { state: "queued" });
		queue = queue
			.then(() => syncPerson(accessToken, person))
			.then(
				() => statuses.set(key, { state: "done" }),
				(error) => {
					if (!isInvalidToken(error)) {
						console.error(error instanceof Error ? error.message : error);
					}
					statuses.set(key, {
						state: "error",
						message: errorMessage(error),
						at: timing.now(),
					});
				},
			);
	}
};

/** The state of someone's last sync; "done" when only stored data exists */
const getSyncStatus = (uid: number): SyncStatus =>
	statuses.get(uid) ?? { state: "done" };

/** Resolves once every queued sync has finished (for tests) */
const syncIdle = () => queue;

export type { SyncPerson, SyncStatus };
export { getSyncStatus, startSync, syncIdle, timing };
