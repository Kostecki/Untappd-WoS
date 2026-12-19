import { Anchor, Container, Group, Tabs, Title } from "@mantine/core";
import {
	IconArrowLeft,
	IconBeer,
	IconBuildingStore,
} from "@tabler/icons-react";
import { Link, Outlet, useLocation, useNavigate } from "react-router";

const tabs = [
	{
		path: "/admin",
		label: "Temporary venues",
		icon: <IconBuildingStore size={16} />,
	},
	{
		path: "/admin/event-beers",
		label: "Event beers",
		icon: <IconBeer size={16} />,
	},
];

/** Shared header and tabs of the admin pages; each tab is its own route */
export default function AdminLayout() {
	const { pathname } = useLocation();
	const navigate = useNavigate();
	const active =
		tabs.find((tab) => tab.path === pathname.replace(/\/$/, ""))?.path ??
		"/admin";

	return (
		<Container size="1000" my="lg">
			<Anchor component={Link} to="/" size="sm" c="dimmed">
				<Group gap={4}>
					<IconArrowLeft size={14} />
					Back
				</Group>
			</Anchor>
			<Title order={2} mt="sm">
				Admin
			</Title>

			<Tabs
				value={active}
				color="untappd"
				onChange={(path) => path && navigate(path)}
				mt="md"
				mb="lg"
			>
				<Tabs.List>
					{tabs.map((tab) => (
						<Tabs.Tab key={tab.path} value={tab.path} leftSection={tab.icon}>
							{tab.label}
						</Tabs.Tab>
					))}
				</Tabs.List>
			</Tabs>

			<Outlet />
		</Container>
	);
}
