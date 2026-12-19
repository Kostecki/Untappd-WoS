import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { redirect } from "react-router";

import type { SessionUser } from "~/auth/auth.server";
import { getFriends, getListView, getUserLists } from "~/untappd/api.server";
import { cached } from "~/untappd/cache.server";
import { isInvalidToken } from "~/untappd/client.server";

// What the event beers page loads besides people's beers. While people load,
// syncing uses up Untappd's rate limit and the page reloads every few
// seconds, so these are cached for longer than elsewhere and fall back to
// the last good copy when Untappd refuses. That copy is kept on disk, so the
// page still works right after a restart.

const listTtlMs = 10 * 60 * 1000;
const friendsTtlMs = 60 * 60 * 1000;

const lastGoodDir = path.join(
	path.resolve(process.env.DATA_DIR ?? "data"),
	"event-beers",
	"last-good",
);

const fileFor = (key: string) =>
	path.join(lastGoodDir, `${key.replace(/[^\w-]/g, "_")}.json`);

const readLastGood = async <T>(key: string): Promise<T | undefined> => {
	try {
		return JSON.parse(await readFile(fileFor(key), "utf8"));
	} catch {
		return undefined;
	}
};

const writeLastGood = async (key: string, value: unknown) => {
	await mkdir(lastGoodDir, { recursive: true });
	const file = fileFor(key);
	await writeFile(`${file}.tmp`, JSON.stringify(value));
	await rename(`${file}.tmp`, file);
};

// Saved values, so an unchanged one isn't written again on every reload
const saved = new WeakSet<object>();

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
		if (value && typeof value === "object" && !saved.has(value)) {
			saved.add(value);
			await writeLastGood(key, value).catch((error) =>
				console.error("Couldn't save", key, error),
			);
		}
		return value;
	} catch (error) {
		if (isInvalidToken(error)) throw redirect("/logout");
		console.error(error instanceof Error ? error.message : error);
		return (await readLastGood<T>(key)) ?? fallback;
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
