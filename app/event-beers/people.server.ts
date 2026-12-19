import type { SessionUser } from "~/auth/auth.server";
import { getUserId } from "~/untappd/api.server";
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
		const uid = await cached(
			`user-id:${userName.toLowerCase()}`,
			userIdTtlMs,
			() => getUserId(user.accessToken, userName),
		);
		return { userName, uid };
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
	friends: Pick<UntappdFriend, "uid" | "user_name">[],
): Promise<Person[]> => {
	const friendIds = new Map(
		friends.map((friend) => [friend.user_name.toLowerCase(), friend.uid]),
	);
	const names = normalizeUserNames(userNames).filter(
		(name) => name.toLowerCase() !== user.userName.toLowerCase(),
	);

	return Promise.all(
		names.map((userName) => {
			const uid = friendIds.get(userName.toLowerCase());
			return uid === undefined
				? lookUp(user, userName)
				: Promise.resolve({ userName, uid });
		}),
	);
};

export type { Person };
export { normalizeUserNames, resolvePeople };
