import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

// Each person's distinct beers, synced from Untappd. People hardly ever
// un-have a beer, so once loaded only new check-ins need fetching.
const peopleDir = path.join(
	path.resolve(process.env.DATA_DIR ?? "data"),
	"event-beers",
);

interface PersonBeers {
	/** Untappd user id; the file is named after it, so renames don't matter */
	uid: number;
	/** User name at the last sync, to make the file readable */
	userName: string;
	/** Every beer id loaded so far */
	bids: number[];
	/** Whether every page has been loaded at least once */
	complete: boolean;
	/** Where an unfinished full load continues */
	nextOffset: number;
	/** Distinct beers Untappd reported at the start of the last load */
	totalCount: number;
	/**
	 * Newest check-in date (ms) seen when the last full load or refresh
	 * started; a refresh reads pages until it gets past it
	 */
	newestCheckinAt: number;
	/** When the last full load or refresh finished (ms) */
	syncedAt: number;
}

const fileFor = (uid: number) =>
	path.join(peopleDir, `${Math.trunc(Math.abs(uid))}.json`);

const readPerson = async (uid: number): Promise<PersonBeers | null> => {
	try {
		return JSON.parse(await readFile(fileFor(uid), "utf8"));
	} catch {
		return null;
	}
};

const writePerson = async (person: PersonBeers) => {
	await mkdir(peopleDir, { recursive: true });
	const file = fileFor(person.uid);
	await writeFile(`${file}.tmp`, JSON.stringify(person));
	await rename(`${file}.tmp`, file);
};

const removePerson = (uid: number) => rm(fileFor(uid), { force: true });

export type { PersonBeers };
export { readPerson, removePerson, writePerson };
