import type { SessionUser } from "~/auth/auth.server";
import type { Person } from "./people.server";
import { readPerson } from "./store.server";

type ListItem = ListViewResponse["items"][number];

/** Had it, hasn't had it, or unknown (not loaded yet, unknown user, error) */
type Had = boolean | null;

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
}

interface HadMatrix {
	/** You first, then the other people */
	people: string[];
	beers: EventBeer[];
}

/**
 * Which of the people have had each beer of a list, from their stored beers
 * (see sync.server.ts); you come from the list's own `has_had`. Someone
 * still loading counts as unknown for beers not found yet.
 */
const getHadMatrix = async (
	user: SessionUser,
	listItems: ListItem[],
	others: Person[],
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
		for (const { userName: name } of others) {
			const person = stored.get(name);
			had[name] = person?.bids.has(beer.bid)
				? true
				: person?.complete
					? false
					: null;
		}
		const values = Object.values(had);

		return {
			bid: beer.bid,
			name: beer.beer_name,
			slug: beer.beer_slug,
			label: beer.beer_label,
			style: beer.beer_style,
			abv: beer.beer_abv,
			brewery: brewery.brewery_name,
			had,
			hadCount: values.filter((value) => value === true).length,
			unknownCount: values.filter((value) => value === null).length,
		};
	});

	// New to everyone first, then the ones fewest people have had
	beers.sort(
		(a, b) =>
			a.hadCount - b.hadCount ||
			a.unknownCount - b.unknownCount ||
			a.brewery.localeCompare(b.brewery) ||
			a.name.localeCompare(b.name),
	);

	return { people, beers };
};

export type { EventBeer, Had, HadMatrix };
export { getHadMatrix };
