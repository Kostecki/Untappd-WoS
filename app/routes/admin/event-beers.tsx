import {
	ActionIcon,
	Alert,
	Anchor,
	Avatar,
	Badge,
	Button,
	Card,
	Container,
	Group,
	Image,
	Loader,
	Select,
	Stack,
	Switch,
	Table,
	TagsInput,
	Text,
	Title,
	Tooltip,
} from "@mantine/core";
import {
	IconArrowLeft,
	IconCheck,
	IconMinus,
	IconQuestionMark,
	IconRefresh,
} from "@tabler/icons-react";
import { useEffect, useState } from "react";
import {
	Form,
	Link,
	useFetcher,
	useNavigation,
	useRevalidator,
} from "react-router";

import type { SessionUser } from "~/auth/auth.server";
import { requireAdmin } from "~/auth/user.server";
import {
	getHadMatrix,
	type Had,
	type HadMatrix,
} from "~/event-beers/had.server";
import { maxBeers, maxPeople } from "~/event-beers/limits";
import { normalizeUserNames, resolvePeople } from "~/event-beers/people.server";
import { removePerson } from "~/event-beers/store.server";
import {
	getSyncStatus,
	type SyncStatus,
	startSync,
} from "~/event-beers/sync.server";
import { getStockList, getUserLists } from "~/routes/home/loader";
import { getFriends } from "~/untappd/api.server";
import { cached } from "~/untappd/cache.server";
import { withFallback } from "~/untappd/client.server";
import type { Route } from "./+types/event-beers";

const friendsTtlMs = 60 * 60 * 1000;

export function meta(_: Route.MetaArgs) {
	return [{ title: "Event beers | Wheel of Styles" }];
}

const loadFriends = (user: SessionUser) =>
	withFallback(
		cached(`${user.id}:friends`, friendsTtlMs, () =>
			getFriends(user.accessToken),
		),
		[],
	);

interface PersonSync {
	uid: number | null;
	status: SyncStatus;
}

type Result =
	| {
			matrix: HadMatrix;
			listName: string;
			/** Per user name but yours: how far loading their beers has come */
			sync: Record<string, PersonSync>;
	  }
	| { error: string };

const loadResult = async (
	user: SessionUser,
	listId: string,
	userNames: string[],
	friends: UntappdFriend[],
): Promise<Result> => {
	if (userNames.length > maxPeople) {
		return { error: `Pick at most ${maxPeople} people.` };
	}

	const list = await getStockList(user, listId);
	if (!list) {
		return { error: "That list couldn't be loaded." };
	}
	if (list.listItems.length > maxBeers) {
		return {
			error: `"${list.listName}" has ${list.listItems.length} beers; the limit is ${maxBeers}.`,
		};
	}

	const people = await resolvePeople(user, userNames, friends);
	// Loads new people and refreshes the others in the background; the page
	// reloads itself until they're done
	await startSync(
		user.accessToken,
		people.flatMap(({ uid, userName }) =>
			uid === null ? [] : [{ uid, userName }],
		),
	);
	const matrix = await getHadMatrix(user, list.listItems, people);
	const sync = Object.fromEntries(
		people.map(({ uid, userName }): [string, PersonSync] => [
			userName,
			{
				uid,
				status:
					uid === null
						? { state: "error", message: "No such Untappd user", at: 0 }
						: getSyncStatus(uid),
			},
		]),
	);
	return { matrix, listName: list.listName, sync };
};

/** Throws away someone's stored beers and loads them all again */
export async function action({ request }: Route.ActionArgs) {
	const user = await requireAdmin(request);
	const form = await request.formData();
	const userName = String(form.get("userName") ?? "").trim();
	const uid = Number(form.get("uid"));
	if (form.get("intent") === "resync" && userName && uid > 0) {
		await removePerson(uid);
		await startSync(user.accessToken, [{ uid, userName }], { force: true });
	}
	return null;
}

export async function loader({ request }: Route.LoaderArgs) {
	const user = await requireAdmin(request);
	const params = new URL(request.url).searchParams;
	const listId = params.get("list");
	const userNames = normalizeUserNames((params.get("users") ?? "").split(","));

	const [lists, friends] = await Promise.all([
		getUserLists(user),
		loadFriends(user),
	]);

	return {
		lists: lists.map((list) => ({
			value: String(list.list_id),
			label: `${list.list_name} (${list.total_item_count})`,
		})),
		friends: friends.map((friend) => ({
			userName: friend.user_name,
			name: [friend.first_name, friend.last_name].filter(Boolean).join(" "),
			avatar: friend.user_avatar,
		})),
		listId,
		userNames,
		result:
			listId && userNames.length > 0
				? await loadResult(user, listId, userNames, friends)
				: null,
	};
}

const HadCell = ({ had }: { had: Had }) => {
	if (had === true) {
		return (
			<Tooltip label="Had it">
				<IconCheck size={18} color="var(--mantine-color-red-6)" />
			</Tooltip>
		);
	}
	if (had === false) {
		return (
			<Tooltip label="Not had">
				<IconMinus size={18} color="var(--mantine-color-green-6)" />
			</Tooltip>
		);
	}
	return (
		<Tooltip label="Unknown: still loading, or their beers couldn't be loaded">
			<IconQuestionMark size={18} color="var(--mantine-color-dimmed)" />
		</Tooltip>
	);
};

const isSyncing = (status?: SyncStatus) =>
	status?.state === "queued" ||
	status?.state === "loading" ||
	status?.state === "waiting";

const syncText = (status: SyncStatus) => {
	switch (status.state) {
		case "queued":
			return "Waiting to load…";
		case "loading":
			return status.total
				? `Loading ${status.loaded}/${status.total}…`
				: "Loading…";
		case "waiting":
			return `Rate limited, ${status.loaded}/${status.total}; resumes ${new Date(status.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
		case "error":
			return status.message;
		case "done":
			return null;
	}
};

const PersonHeader = ({
	name,
	sync,
}: {
	name: string;
	/** Missing for you */
	sync?: PersonSync;
}) => {
	const fetcher = useFetcher();
	const status = sync?.status;
	const text = status && syncText(status);

	return (
		<Stack gap={2} align="center">
			<Group gap={4} wrap="nowrap">
				<Anchor
					href={`https://untappd.com/user/${encodeURIComponent(name)}`}
					target="_blank"
					size="sm"
				>
					{name}
				</Anchor>
				{sync?.uid && status && !isSyncing(status) && (
					<fetcher.Form method="post">
						<input type="hidden" name="intent" value="resync" />
						<input type="hidden" name="uid" value={sync.uid} />
						<input type="hidden" name="userName" value={name} />
						<Tooltip label="Load all their beers again">
							<ActionIcon
								type="submit"
								variant="subtle"
								color="gray"
								size="xs"
								loading={fetcher.state !== "idle"}
								aria-label={`Reload ${name}'s beers`}
							>
								<IconRefresh size={12} />
							</ActionIcon>
						</Tooltip>
					</fetcher.Form>
				)}
			</Group>
			{text && (
				<Text
					size="xs"
					c={status?.state === "error" ? "red" : "dimmed"}
					fw={400}
				>
					{text}
				</Text>
			)}
		</Stack>
	);
};

/** Reloads the page every few seconds while someone's beers are loading */
const useRevalidateWhile = (active: boolean) => {
	const { revalidate, state } = useRevalidator();
	useEffect(() => {
		if (!active || state !== "idle") return;
		const timer = setTimeout(revalidate, 3000);
		return () => clearTimeout(timer);
	}, [active, state, revalidate]);
};

const Results = ({
	matrix,
	listName,
	sync,
}: {
	matrix: HadMatrix;
	listName: string;
	sync: Record<string, PersonSync>;
}) => {
	useRevalidateWhile(
		Object.values(sync).some((person) => isSyncing(person.status)),
	);
	const [onlyNew, setOnlyNew] = useState(false);
	const newCount = matrix.beers.filter(
		(beer) => beer.hadCount === 0 && beer.unknownCount === 0,
	).length;
	const beers = onlyNew
		? matrix.beers.filter((beer) => beer.hadCount === 0)
		: matrix.beers;

	return (
		<Card withBorder mt="lg" padding="lg">
			<Group justify="space-between" mb="sm">
				<Text fw={500}>
					{listName}: {newCount} of {matrix.beers.length} new to everyone
				</Text>
				<Switch
					label="Only beers nobody has had"
					checked={onlyNew}
					onChange={(event) => setOnlyNew(event.currentTarget.checked)}
				/>
			</Group>
			<Table.ScrollContainer minWidth={500}>
				<Table striped highlightOnHover stickyHeader>
					<Table.Thead>
						<Table.Tr>
							<Table.Th>Beer</Table.Th>
							{matrix.people.map((name) => (
								<Table.Th key={name} ta="center">
									<PersonHeader name={name} sync={sync[name]} />
								</Table.Th>
							))}
						</Table.Tr>
					</Table.Thead>
					<Table.Tbody>
						{beers.map((beer) => (
							<Table.Tr key={beer.bid}>
								<Table.Td>
									<Group gap="sm" wrap="nowrap">
										<Image src={beer.label} w={36} h={36} radius="sm" />
										<div>
											<Anchor
												href={`https://untappd.com/b/${beer.slug}/${beer.bid}`}
												target="_blank"
												size="sm"
												fw={500}
											>
												{beer.name}
											</Anchor>
											<Text size="xs" c="dimmed">
												{beer.brewery} · {beer.style} · {beer.abv}%
											</Text>
										</div>
										{beer.hadCount === 0 && beer.unknownCount === 0 && (
											<Badge color="green" variant="light" size="sm">
												New
											</Badge>
										)}
									</Group>
								</Table.Td>
								{matrix.people.map((name) => (
									<Table.Td key={name}>
										<Group justify="center">
											<HadCell had={beer.had[name]} />
										</Group>
									</Table.Td>
								))}
							</Table.Tr>
						))}
					</Table.Tbody>
				</Table>
			</Table.ScrollContainer>
		</Card>
	);
};

export default function EventBeers({ loaderData }: Route.ComponentProps) {
	const { lists, friends, listId, userNames, result } = loaderData;
	const navigation = useNavigation();
	const loading = navigation.state === "loading";
	// Submitting the form reloads this page with the new list and people
	const checking =
		loading && navigation.location.pathname === "/admin/event-beers";
	const friendsByName = new Map(
		friends.map((friend) => [friend.userName, friend]),
	);

	return (
		<Container size="1000" my="lg">
			<Anchor component={Link} to="/admin" size="sm" c="dimmed">
				<Group gap={4}>
					<IconArrowLeft size={14} />
					Admin
				</Group>
			</Anchor>
			<Title order={2} mt="sm">
				Event beers
			</Title>
			<Text c="dimmed" size="sm">
				Which beers on a list the people at an event have already had.
			</Text>

			<Card withBorder mt="lg" padding="lg">
				<Form method="get">
					<Stack gap="sm">
						<Select
							name="list"
							label="List"
							data={lists}
							defaultValue={listId}
							required
							allowDeselect={false}
						/>
						<TagsInput
							name="users"
							label="People"
							description="Pick friends or type any Untappd username"
							data={friends.map((friend) => friend.userName)}
							defaultValue={userNames}
							maxTags={maxPeople}
							clearable
							renderOption={({ option }) => {
								const friend = friendsByName.get(option.value);
								return (
									<Group gap="sm" wrap="nowrap">
										<Avatar src={friend?.avatar} size="sm" />
										<div>
											<Text size="sm">{option.value}</Text>
											{friend?.name && (
												<Text size="xs" c="dimmed">
													{friend.name}
												</Text>
											)}
										</div>
									</Group>
								);
							}}
						/>
						<Group>
							<Button type="submit" loading={loading}>
								Check
							</Button>
						</Group>
					</Stack>
				</Form>
			</Card>

			{checking ? (
				<Group mt="lg" gap="sm">
					<Loader size="sm" />
					<Text size="sm" c="dimmed">
						Checking what everyone has had…
					</Text>
				</Group>
			) : result && "error" in result ? (
				<Alert color="red" mt="lg">
					{result.error}
				</Alert>
			) : (
				result && (
					<Results
						key={`${listId}:${userNames.join(",")}`}
						matrix={result.matrix}
						listName={result.listName}
						sync={result.sync}
					/>
				)
			)}
		</Container>
	);
}
