import type { Case } from "./case";

/** One subsystem's changed files, as a file ID's suffix and a path. */
const filesOf = (
	ownerId: string,
	folder: string,
	names: Array<[suffix: string, name: string, status?: Case["files"][number]["status"]]>,
): Case["files"] =>
	names.map(([suffix, name, status = "modified"]): Case["files"][number] => ({
		fileId: `file_${suffix}`,
		path: `${folder}/${name}`,
		ownerId,
		status,
	}));

const imports = (source: string, target: string): Case["edges"][number] => ({
	id: `edge_${source}_${target}`,
	kind: "imports",
	sourceFileId: `file_${source}`,
	targetFileId: `file_${target}`,
});

/** Flowkit #482, a fictional pull request that adds retries with backoff to a workflow engine. */
export const pr482: Case = {
	folder: "pr-482",
	snapshotId: "snap_482",
	comparisonId: "cmp_482",
	repositoryId: "repo_flowkit",
	analyzer: { id: "typescript", version: "0.1.0" },
	systems: [
		{ id: "sys_core", name: "Core Engine" },
		{ id: "sys_data", name: "Data Layer" },
		{ id: "sys_api", name: "API Gateway" },
		{ id: "sys_frontend", name: "Frontend" },
		{ id: "sys_infrastructure", name: "Infrastructure" },
		{ id: "sys_integrations", name: "Integrations" },
	],
	subsystems: [
		{ id: "sub_execution", name: "Execution", systemId: "sys_core" },
		{ id: "sub_expressions", name: "Expressions", systemId: "sys_core" },
		{ id: "sub_triggers", name: "Triggers", systemId: "sys_core" },
		{ id: "sub_validation", name: "Validation", systemId: "sys_core" },
		{ id: "sub_storage", name: "Storage", systemId: "sys_data" },
		{ id: "sub_queries", name: "Queries", systemId: "sys_data" },
		{ id: "sub_cache", name: "Cache", systemId: "sys_data" },
		{ id: "sub_routing", name: "Routing", systemId: "sys_api" },
		{ id: "sub_auth", name: "Auth", systemId: "sys_api" },
		{ id: "sub_rate_limits", name: "Rate limits", systemId: "sys_api" },
		{ id: "sub_editor", name: "Editor", systemId: "sys_frontend" },
		{ id: "sub_workspace", name: "Workspace", systemId: "sys_frontend" },
		{ id: "sub_design_system", name: "Design system", systemId: "sys_frontend" },
		{ id: "sub_onboarding", name: "Onboarding", systemId: "sys_frontend" },
		{ id: "sub_observability", name: "Observability", systemId: "sys_infrastructure" },
		{ id: "sub_deployments", name: "Deployments", systemId: "sys_infrastructure" },
		{ id: "sub_secrets", name: "Secrets", systemId: "sys_infrastructure" },
		{ id: "sub_queues", name: "Queues", systemId: "sys_infrastructure" },
		{ id: "sub_webhooks", name: "Webhooks", systemId: "sys_integrations" },
		{ id: "sub_connectors", name: "Connectors", systemId: "sys_integrations" },
		{ id: "sub_oauth", name: "OAuth", systemId: "sys_integrations" },
	],
	files: [
		...filesOf("sub_execution", "src/execution", [
			["executor", "executor.ts"],
			["scheduler", "scheduler.ts"],
			["retry_policy", "retryPolicy.ts", "added"],
			["backoff", "backoff.ts", "added"],
			["job", "job.ts"],
			["executor_test", "executor.test.ts"],
		]),
		...filesOf("sub_storage", "src/storage", [
			["database", "database.ts"],
			["migration", "migration.sql", "added"],
		]),
		...filesOf("sub_queries", "src/queries", [["pending", "pending.ts"]]),
		...filesOf("sub_routing", "src/api", [
			["workflows", "workflows.ts"],
			["schema", "schema.ts"],
			["response", "response.ts"],
		]),
		...filesOf("sub_editor", "ui/editor", [
			["retry_settings", "RetrySettings.vue"],
			["attempt_badge", "AttemptBadge.vue", "added"],
		]),
		...filesOf("sub_workspace", "ui/workspace", [["history", "history.ts"]]),
		...filesOf("sub_observability", "src/observability", [
			["metrics", "metrics.ts"],
			["tracing", "tracing.ts"],
		]),
		...filesOf("sub_webhooks", "src/webhooks", [["notify", "notify.ts"]]),
	],
	unchangedFiles: [],
	edges: [
		imports("executor", "scheduler"),
		imports("executor", "retry_policy"),
		imports("executor", "backoff"),
		{ ...imports("scheduler", "database"), line: 3 },
		imports("scheduler", "pending"),
		{ ...imports("database", "migration"), kind: "reads" },
		imports("pending", "database"),
		imports("workflows", "executor"),
		imports("workflows", "schema"),
		imports("workflows", "response"),
		imports("retry_settings", "database"),
		imports("retry_settings", "workflows"),
		imports("attempt_badge", "retry_settings"),
		imports("history", "response"),
		imports("executor", "metrics"),
		imports("tracing", "metrics"),
		imports("notify", "executor"),
		imports("executor_test", "executor"),
		imports("retry_policy", "job"),
	],
	evidence: [
		{
			id: "ev_cancel_check",
			kind: "check",
			source: "independent-check",
			summary:
				"A step cancelled while it waits is still booked to run again: the cancellation test expects no booking and sees one.",
			fileId: "file_executor",
			line: 89,
		},
		{
			id: "ev_race",
			kind: "hypothesis",
			source: "personal-runner",
			summary:
				"Two processes may find the same run free before either reserves it, and no check reserves one run from two at once.",
			fileId: "file_database",
			line: 58,
		},
		{
			id: "ev_boundary",
			kind: "rule",
			source: "personal-runner",
			summary:
				"The editor imports a default from server storage, and the boundary rule lets the interface import shared contracts only.",
			fileId: "file_retry_settings",
			line: 2,
		},
	],
	// Queries has a changed file and no change here, so one area shows with no description change.
	behaviorChanges: [
		{
			id: "bc_core_failure",
			entity: { kind: "system", id: "sys_core" },
			sectionId: "failure",
			baseText: "A step that fails ends its workflow.",
			proposedText: "A step that fails runs again, until it ends well or has failed 4 times.",
			evidenceIds: [],
			verification: "unverified",
		},
		{
			id: "bc_execution_recovery",
			entity: { kind: "subsystem", id: "sub_execution" },
			sectionId: "recovery",
			baseText: "A step runs once.",
			proposedText:
				"A step that fails waits, then runs again. Each wait is about twice the one before, up to 30 seconds.",
			evidenceIds: [],
			verification: "unverified",
			at: { fileId: "file_executor", line: 82 },
		},
		{
			id: "bc_storage_booking",
			entity: { kind: "subsystem", id: "sub_storage" },
			sectionId: "booking",
			baseText: "A booked run has its job and the time it is due.",
			proposedText:
				"A booked run has its job, the time it is due, how often the job failed and the process that reserved it.",
			evidenceIds: ["ev_race"],
			verification: "unverified",
			at: { fileId: "file_database", line: 40 },
		},
		{
			id: "bc_executor_failure",
			entity: { kind: "file", id: "file_executor" },
			sectionId: "failure",
			baseText: "A step that throws has failed, and its cause is returned.",
			proposedText:
				"A step that throws waits and books its next run, unless the retry policy gives up on it. A step cancelled while it waits isn't booked.",
			evidenceIds: ["ev_cancel_check"],
			verification: "failed",
			at: { fileId: "file_executor", line: 78 },
		},
		{
			id: "bc_scheduler_start",
			entity: { kind: "file", id: "file_scheduler" },
			sectionId: "start",
			baseText: "Looks for due runs once a second, and starts each one.",
			proposedText:
				"Looks for due runs 4 times a second, and starts each one that no other process reserved first.",
			evidenceIds: ["ev_race"],
			verification: "unverified",
			at: { fileId: "file_scheduler", line: 14 },
		},
		{
			id: "bc_retry_policy_limit",
			entity: { kind: "file", id: "file_retry_policy" },
			sectionId: "limit",
			baseText: null,
			proposedText: "Lets a step run 4 times at most, and never again after a permanent error.",
			evidenceIds: [],
			verification: "unverified",
			at: { fileId: "file_retry_policy", line: 11 },
		},
	],
	patterns: [],
	reviewPaths: [
		{
			id: "path_retry",
			question: "What runs when a workflow step is retried?",
			entryPointIds: ["file_workflows"],
			testFileIds: ["file_executor_test"],
		},
	],
	marks: [],
};
