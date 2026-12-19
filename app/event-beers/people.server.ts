import type { SessionUser } from "~/auth/auth.server";
import { getUserSummary, shortName } from "~/untappd/api.server";
import { cached } from "~/untappd/cache.server";
import { isInvalidToken, UntappdError } from "~/untappd/client.server";

/**
 * Someone at the event. `uid` is null when Untappd doesn't know the name, or
 * when looking it up failed (`lookupFailed`, e.g. rate limited; retried on
 * the next load).
 */
interface Person {
	userName: string;
	uid: number | null;
	/** Their name as Untappd shows it ("Jacob K"), when known and set */
	name?: string;
	lookupFailed?: true;
}

// User ids never change; names rarely do
const userIdTtlMs = 24 * 60 * 60 * 1000;

/** Trimmed, without duplicates (user names are case-insensitive) */
const normalizeUserNames = (userNames: string[]) => {
	const seen = new Set<string>();
	return userNames
		.map((name) => name.trim())
		.filter((name) => {
			const key = name.toLowerCase();
			if (!name || seen.has(key)) return false;
			seen.add(key);
			return true;
		});
};

/** The person with their id; failures other than "no such user" aren't cached */
const lookUp = async (user: SessionUser, userName: string): Promise<Person> => {
	try {
		const { uid, name } = await cached(
			`user-summary:${userName.toLowerCase()}`,
			userIdTtlMs,
			() => getUserSummary(user.accessToken, userName),
		);
		return { userName, uid, name: name || undefined };
	} catch (error) {
		if (isInvalidToken(error)) throw error;
		if (error instanceof UntappdError && error.status === 404) {
			return { userName, uid: null };
		}
		console.error(error instanceof Error ? error.message : error);
		return { userName, uid: null, lookupFailed: true };
	}
};

/**
 * The people for the given names, without you: friends' ids come from the
 * friends list, anyone else's from Untappd (cached)
 */
const resolvePeople = async (
	user: SessionUser,
	userNames: string[],
	friends: Pick<
		UntappdFriend,
		"uid" | "user_name" | "first_name" | "last_name"
	>[],
): Promise<Person[]> => {
	const friendsByName = new Map(
		friends.map((friend) => [friend.user_name.toLowerCase(), friend]),
	);
	const names = normalizeUserNames(userNames).filter(
		(name) => name.toLowerCase() !== user.userName.toLowerCase(),
	);

	return Promise.all(
		names.map((userName) => {
			const friend = friendsByName.get(userName.toLowerCase());
			return friend
				? Promise.resolve({
						userName,
						uid: friend.uid,
						name: shortName(friend) || undefined,
					})
				: lookUp(user, userName);
		}),
	);
};

export type { Person };
export { normalizeUserNames, resolvePeople };
