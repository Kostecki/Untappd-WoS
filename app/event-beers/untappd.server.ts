import { redirect } from "react-router";

import type { SessionUser } from "~/auth/auth.server";
import { getFriends, getListView, getUserLists } from "~/untappd/api.server";
import { cached } from "~/untappd/cache.server";
import { isInvalidToken } from "~/untappd/client.server";

// What the event beers page loads besides people's beers. While people load,
// syncing uses up Untappd's rate limit and the page reloads every few
// seconds, so these are cached for longer than elsewhere and fall back to
// the last good copy when Untappd refuses.

const listTtlMs = 10 * 60 * 1000;
const friendsTtlMs = 60 * 60 * 1000;

const lastGood = new Map<string, unknown>();

/**
 * `load`, cached; when it fails, the last value it returned, or
 * `fallback` if it never succeeded. An invalid token logs the user out.
 */
const cachedOrLastGood = async <T>(
	key: string,
	ttlMs: number,
	load: () => Promise<T>,
	fallback: T,
): Promise<T> => {
	try {
		const value = await cached(key, ttlMs, load);
		lastGood.set(key, value);
		return value;
	} catch (error) {
		if (isInvalidToken(error)) throw redirect("/logout");
		console.error(error instanceof Error ? error.message : error);
		return lastGood.has(key) ? (lastGood.get(key) as T) : fallback;
	}
};

const loadLists = (user: SessionUser) =>
	cachedOrLastGood(
		`${user.id}:event-beers:lists`,
		listTtlMs,
		() => getUserLists(user.accessToken),
		[],
	);

/** A list with all its beers; null if it couldn't be loaded */
const loadList = (user: SessionUser, listId: string) =>
	cachedOrLastGood(
		`${user.id}:event-beers:list:${listId}`,
		listTtlMs,
		() => getListView(user.accessToken, listId),
		null,
	);

const loadFriends = (user: SessionUser) =>
	cachedOrLastGood(
		`${user.id}:event-beers:friends`,
		friendsTtlMs,
		() => getFriends(user.accessToken),
		[],
	);

export { cachedOrLastGood, loadFriends, loadList, loadLists };
