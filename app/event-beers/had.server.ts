import type { SessionUser } from "~/auth/auth.server";
import type { Person } from "./people.server";
import { readPerson } from "./store.server";

type ListItem = ListViewResponse["items"][number];

/**
 * Had it, hasn't had it, not found yet while their beers are still loading
 * ("pending"), or unknown (their beers can't be loaded: private profile,
 * unknown user, error)
 */
type Had = boolean | "pending" | null;

/** Someone to check; `failed` when loading their beers failed */
interface MatrixPerson extends Person {
	failed: boolean;
}

interface EventBeer {
	bid: number;
	name: string;
	slug: string;
	label: string;
	style: string;
	abv: number;
	brewery: string;
	/** Per user name, in the order the people were given */
	had: Record<string, Had>;
	/** People (you included) who have had it */
	hadCount: number;
	/** People (you included) it's unknown for */
	unknownCount: number;
	/** People whose beers are still loading and haven't shown it yet */
	pendingCount: number;
	/** Nobody has had it, by everyone's fully loaded beers */
	newToEveryone: boolean;
}

interface HadMatrix {
	/** You first, then the other people */
	people: string[];
	beers: EventBeer[];
}

/**
 * Which of the people have had each beer of a list, from their stored beers
 * (see sync.server.ts); you come from the list's own `has_had`. A beer
 * only counts as not had once someone's beers are fully loaded.
 */
const getHadMatrix = async (
	user: SessionUser,
	listItems: ListItem[],
	others: MatrixPerson[],
): Promise<HadMatrix> => {
	const stored = new Map(
		await Promise.all(
			others.map(async ({ userName, uid }) => {
				const person = uid === null ? null : await readPerson(uid);
				return [
					userName,
					person && { complete: person.complete, bids: new Set(person.bids) },
				] as const;
			}),
		),
	);

	const people = [user.userName, ...others.map((person) => person.userName)];
	const beers = listItems.map(({ beer, brewery }): EventBeer => {
		const had: Record<string, Had> = {
			[user.userName]: beer.has_had ?? null,
		};
		for (const { userName: name, failed } of others) {
			const person = stored.get(name);
			had[name] = person?.bids.has(beer.bid)
				? true
				: person?.complete
					? false
					: failed
						? null
						: "pending";
		}
		const values = Object.values(had);
		const count = (value: Had) => values.filter((v) => v === value).length;
		const hadCount = count(true);
		const unknownCount = count(null);
		const pendingCount = count("pending");

		return {
			bid: beer.bid,
			name: beer.beer_name,
			slug: beer.beer_slug,
			label: beer.beer_label,
			style: beer.beer_style,
			abv: beer.beer_abv,
			brewery: brewery.brewery_name,
			had,
			hadCount,
			unknownCount,
			pendingCount,
			newToEveryone: hadCount + unknownCount + pendingCount === 0,
		};
	});

	// New to everyone first, then the ones fewest people have had
	beers.sort(
		(a, b) =>
			a.hadCount - b.hadCount ||
			a.unknownCount + a.pendingCount - (b.unknownCount + b.pendingCount) ||
			a.brewery.localeCompare(b.brewery) ||
			a.name.localeCompare(b.name),
	);

	return { people, beers };
};

export type { EventBeer, Had, HadMatrix, MatrixPerson };
export { getHadMatrix };
