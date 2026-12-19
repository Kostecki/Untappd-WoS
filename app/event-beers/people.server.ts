import type { SessionUser } from "~/auth/auth.server";
import { getUserId } from "~/untappd/api.server";
import { cached } from "~/untappd/cache.server";
import { isInvalidToken } from "~/untappd/client.server";

/** Someone at the event; `uid` is null when Untappd doesn't know the name */
interface Person {
	userName: string;
	uid: number | null;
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

const lookUpUserId = (user: SessionUser, userName: string) =>
	cached(`user-id:${userName.toLowerCase()}`, userIdTtlMs, () =>
		getUserId(user.accessToken, userName),
	).catch((error) => {
		if (isInvalidToken(error)) throw error;
		return null;
	});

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
		names.map(async (userName) => ({
			userName,
			uid:
				friendIds.get(userName.toLowerCase()) ??
				(await lookUpUserId(user, userName)),
		})),
	);
};

export type { Person };
export { normalizeUserNames, resolvePeople };
