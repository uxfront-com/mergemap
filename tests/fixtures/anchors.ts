import type { Case } from "./case";

const dispatch = "services/dispatch/src";
const tracking = "services/tracking/src";
const api = "services/api/src";

const imports = (source: string, target: string): Case["edges"][number] => ({
	id: `edge_${source}_${target}`,
	kind: "imports",
	sourceFileId: `file_${source}`,
	targetFileId: `file_${target}`,
});

/** What the three behavior changes in the route planner share. */
const inRoutePlanner: Pick<
	Case["behaviorChanges"][number],
	"entity" | "evidenceIds" | "verification"
> = {
	entity: { kind: "file", id: "file_route_planner" },
	evidenceIds: [],
	verification: "unverified",
};

/**
 * Parcelway, a fictional delivery service: a pull request with several behavior changes anchored
 * in one file, a finding in a second file and a behavior section the head removes.
 */
export const anchors: Case = {
	folder: "scale/anchors",
	snapshotId: "snap_anchors",
	comparisonId: "cmp_anchors",
	pullRequest: {
		id: "pr_anchors",
		number: 46,
		title: "Plan routes by arrival time",
		intent:
			"A route is planned by when each parcel has to arrive, and the status feed tells people when that changes.",
		author: "tomas",
		openedAt: "2026-01-04T08:30:00Z",
	},
	commits: null,
	checks: [],
	repositoryId: "repo_parcelway",
	analyzer: { id: "typescript", version: "0.1.0" },
	systems: [
		{ id: "sys_dispatch", name: "Dispatch" },
		{ id: "sys_tracking", name: "Tracking" },
		{ id: "sys_platform", name: "Platform" },
	],
	subsystems: [
		{ id: "sub_planning", name: "Route planning", systemId: "sys_dispatch" },
		{ id: "sub_fleet", name: "Fleet", systemId: "sys_dispatch" },
		// Only the unchanged file is here, so a count of touched subsystems that takes it in is wrong.
		{ id: "sub_vehicles", name: "Vehicle rules", systemId: "sys_dispatch" },
		{ id: "sub_feed", name: "Status feed", systemId: "sys_tracking" },
		{ id: "sub_notifications", name: "Notifications", systemId: "sys_tracking" },
		{ id: "sub_api", name: "Public API", systemId: "sys_platform" },
	],
	files: [
		{
			fileId: "file_route_planner",
			path: `${dispatch}/route-planner.ts`,
			ownerId: "sub_planning",
			status: "modified",
		},
		{
			fileId: "file_route_planner_test",
			path: `${dispatch}/route-planner.test.ts`,
			ownerId: "sub_planning",
			status: "modified",
		},
		{
			fileId: "file_geometry",
			path: `${dispatch}/geometry.ts`,
			ownerId: "sub_planning",
			status: "modified",
		},
		{
			fileId: "file_model",
			path: `${dispatch}/model.ts`,
			ownerId: "sub_planning",
			status: "modified",
		},
		{
			fileId: "file_plan_options",
			path: `${dispatch}/plan-options.ts`,
			ownerId: "sub_planning",
			status: "added",
		},
		{
			fileId: "file_roster",
			path: `${dispatch}/fleet/roster.ts`,
			ownerId: "sub_fleet",
			status: "modified",
		},
		{
			fileId: "file_status_feed",
			path: `${tracking}/status-feed.ts`,
			ownerId: "sub_feed",
			status: "modified",
		},
		{
			fileId: "file_status_feed_test",
			path: `${tracking}/status-feed.test.ts`,
			ownerId: "sub_feed",
			status: "added",
		},
		{
			fileId: "file_events",
			path: `${tracking}/events.ts`,
			ownerId: "sub_feed",
			status: "modified",
		},
		{
			fileId: "file_estimate",
			path: `${tracking}/estimate.ts`,
			ownerId: "sub_feed",
			status: "added",
		},
		{
			fileId: "file_sms",
			path: `${tracking}/notifications/sms.ts`,
			ownerId: "sub_notifications",
			status: "modified",
		},
		{
			fileId: "file_mail",
			path: `${tracking}/notifications/mail.ts`,
			ownerId: "sub_notifications",
			status: "modified",
		},
		{
			fileId: "file_on_the_way",
			path: `${tracking}/notifications/templates/on-the-way.txt`,
			ownerId: "sub_notifications",
			status: "modified",
		},
		{
			fileId: "file_plans_route",
			path: `${api}/routes/plans.ts`,
			ownerId: "sub_api",
			status: "modified",
		},
		{
			fileId: "file_tracking_route",
			path: `${api}/routes/tracking.ts`,
			ownerId: "sub_api",
			status: "modified",
		},
		{
			fileId: "file_plan_schema",
			path: `${api}/schema/plan.ts`,
			ownerId: "sub_api",
			status: "modified",
		},
		{
			fileId: "file_openapi",
			path: "services/api/openapi.yaml",
			ownerId: "sub_api",
			status: "modified",
		},
	],
	unchangedFiles: [
		{
			fileId: "file_vehicle_limits",
			path: `${dispatch}/vehicle-limits.ts`,
			ownerId: "sub_vehicles",
		},
	],
	edges: [
		imports("route_planner", "geometry"),
		imports("route_planner", "model"),
		imports("route_planner", "vehicle_limits"),
		imports("route_planner_test", "route_planner"),
		imports("status_feed", "model"),
		imports("status_feed", "events"),
		imports("plans_route", "route_planner"),
		imports("tracking_route", "status_feed"),
	],
	evidence: [
		{
			id: "ev_stale_estimate",
			kind: "hypothesis",
			source: "personal-runner",
			summary:
				"A second plan for a parcel may publish an earlier arrival after a later one, and no check plans the same parcel twice.",
			fileId: "file_status_feed",
			line: 23,
		},
	],
	behaviorChanges: [
		{
			...inRoutePlanner,
			id: "bc_capacity",
			sectionId: "capacity",
			baseText: "Every vehicle carries up to the depot's one load limit.",
			proposedText: "Each vehicle carries up to its own load limit.",
			at: { fileId: "file_route_planner", line: 76 },
		},
		{
			...inRoutePlanner,
			id: "bc_arrival",
			sectionId: "arrival",
			baseText: null,
			proposedText: "An arrival is the route's clock and the time to drive at the plan's speed.",
			at: { fileId: "file_route_planner", line: 82 },
		},
		{
			...inRoutePlanner,
			id: "bc_order",
			sectionId: "order",
			baseText: "Parcels are planned in the order they were booked.",
			proposedText: "Heavy parcels are planned first.",
			at: { fileId: "file_route_planner", line: 147 },
		},
		{
			id: "bc_polling",
			entity: { kind: "subsystem", id: "sub_feed" },
			sectionId: "polling",
			baseText: "A client asks for a parcel's status once a minute.",
			proposedText: null,
			evidenceIds: ["ev_stale_estimate"],
			verification: "unverified",
		},
	],
	patterns: [],
	reviewPaths: [],
	marks: [],
};
