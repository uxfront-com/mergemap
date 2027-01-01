// Generated from schemas/ by scripts/validators.ts. Change a schema, then run `pnpm run generate`.

import ucs2lengthModule from "ajv/dist/runtime/ucs2length.js";

// Node gives a CommonJS module's exports as its default import, and a bundler may give their own.
const ucs2length = ucs2lengthModule.default ?? ucs2lengthModule;

export const analyzerMessage = validate20;
const schema31 = {
	$schema: "https://json-schema.org/draft/2020-12/schema",
	$id: "analyzer-message.schema.json",
	title: "AnalyzerMessage",
	description:
		"One line of the newline-delimited exchange between the runner and the engine. A line is at most 1 MiB (1048576 bytes), and all the lines of a request at most 512 MiB (536870912 bytes), without those of its indexes.",
	oneOf: [
		{
			title: "AnalyzeMessage",
			type: "object",
			required: ["type", "requestId", "protocolVersion", "base", "head"],
			properties: {
				type: { const: "analyze" },
				requestId: { $ref: "common.schema.json#/$defs/Id" },
				protocolVersion: { type: "integer", minimum: 1, maximum: 4294967295, format: "uint32" },
				base: { $ref: "common.schema.json#/$defs/ObjectId" },
				head: { $ref: "common.schema.json#/$defs/ObjectId" },
			},
			description: "Opens a request. Its indexes follow if it has any, then its files, then `end`.",
		},
		{
			title: "IndexMessage",
			description:
				"A SCIP index of the code of one side. The engine uses it only when it's shown to match that side.",
			type: "object",
			required: ["type", "requestId", "name", "commit", "content"],
			properties: {
				type: { const: "index" },
				requestId: { $ref: "common.schema.json#/$defs/Id" },
				name: {
					description: "The name of the index's file, without its folder.",
					$ref: "common.schema.json#/$defs/Text",
				},
				commit: {
					description: "The commit the index was made from, or null when nothing says so.",
					oneOf: [{ $ref: "common.schema.json#/$defs/ObjectId" }, { type: "null" }],
				},
				content: { $ref: "#/$defs/IndexContent" },
			},
		},
		{
			title: "ChunkMessage",
			description: "One chunk of the `data` index announced just before it.",
			type: "object",
			required: ["type", "requestId", "index", "last", "data"],
			properties: {
				type: { const: "chunk" },
				requestId: { $ref: "common.schema.json#/$defs/Id" },
				index: {
					description: "The chunk's place in its index, from 0.",
					type: "integer",
					minimum: 0,
					maximum: 4294967295,
					format: "uint32",
				},
				last: { type: "boolean" },
				data: {
					description:
						"At most 128 KiB (131072 bytes) of the index, as base64 with its padding. Empty for an empty index.",
					type: "string",
				},
			},
		},
		{
			title: "FileMessage",
			description:
				"One file on one side: `old` is the base and `new` is the head. A request has at most 200000, both sides together.",
			type: "object",
			required: ["type", "requestId", "fileId", "side", "path", "blob", "content"],
			properties: {
				type: { const: "file" },
				requestId: { $ref: "common.schema.json#/$defs/Id" },
				fileId: { $ref: "common.schema.json#/$defs/Id" },
				side: { $ref: "common.schema.json#/$defs/Side" },
				path: { $ref: "common.schema.json#/$defs/Text" },
				blob: { $ref: "common.schema.json#/$defs/ObjectId" },
				content: {
					description:
						"What the request carries of the file. Only `text` has `source` messages after it. A file whose text is over 10 MiB (10485760 bytes) is sent as `truncated`.",
					type: "string",
					enum: ["text", "binary", "truncated", "inaccessible"],
				},
			},
		},
		{
			title: "SourceMessage",
			description: "One chunk of the `text` file announced just before it.",
			type: "object",
			required: ["type", "requestId", "fileId", "side", "index", "last", "data"],
			properties: {
				type: { const: "source" },
				requestId: { $ref: "common.schema.json#/$defs/Id" },
				fileId: { $ref: "common.schema.json#/$defs/Id" },
				side: { $ref: "common.schema.json#/$defs/Side" },
				index: {
					description: "The chunk's place in its file, from 0.",
					type: "integer",
					minimum: 0,
					maximum: 4294967295,
					format: "uint32",
				},
				last: { type: "boolean" },
				data: {
					description:
						"At most 128 KiB (131072 bytes) of the text as UTF-8, split between characters. Empty for an empty file.",
					type: "string",
				},
			},
		},
		{
			title: "EndMessage",
			description: "Closes a request, so the engine can tell a whole one from a cut one.",
			type: "object",
			required: ["type", "requestId", "files"],
			properties: {
				type: { const: "end" },
				requestId: { $ref: "common.schema.json#/$defs/Id" },
				files: {
					description: "How many `file` messages came before it.",
					type: "integer",
					minimum: 0,
					maximum: 4294967295,
					format: "uint32",
				},
			},
		},
		{
			title: "CancelMessage",
			type: "object",
			required: ["type", "requestId"],
			properties: {
				type: { const: "cancel" },
				requestId: { $ref: "common.schema.json#/$defs/Id" },
			},
		},
		{
			title: "FactsMessage",
			description: "What one adapter found in one file.",
			type: "object",
			required: [
				"type",
				"requestId",
				"fileId",
				"side",
				"producer",
				"declarations",
				"references",
				"edges",
			],
			properties: {
				type: { const: "facts" },
				requestId: { $ref: "common.schema.json#/$defs/Id" },
				fileId: { $ref: "common.schema.json#/$defs/Id" },
				side: { $ref: "common.schema.json#/$defs/Side" },
				producer: { $ref: "common.schema.json#/$defs/Producer" },
				declarations: { type: "array", items: { $ref: "#/$defs/Declaration" } },
				references: { type: "array", items: { $ref: "#/$defs/Reference" } },
				edges: { type: "array", items: { $ref: "#/$defs/SpannedEdge" } },
				linksComplete: {
					description:
						"Whether each link from this file that the other side has from the same producer, and this side lacks, is known to be gone. False when one may only have been left out here. A producer that never compares the sides leaves it out.",
					type: "boolean",
				},
			},
		},
		{
			title: "DiagnosticMessage",
			type: "object",
			required: ["type", "requestId", "severity", "message"],
			properties: {
				type: { const: "diagnostic" },
				requestId: { $ref: "common.schema.json#/$defs/Id" },
				severity: { type: "string", enum: ["error", "warning", "info"] },
				message: { $ref: "common.schema.json#/$defs/Text" },
				file: { $ref: "#/$defs/FileSide" },
				span: { $ref: "#/$defs/ByteSpan" },
				producer: { $ref: "common.schema.json#/$defs/Producer" },
			},
		},
		{
			title: "CoverageMessage",
			type: "object",
			required: ["type", "requestId", "side", "coverage"],
			properties: {
				type: { const: "coverage" },
				requestId: { $ref: "common.schema.json#/$defs/Id" },
				side: { $ref: "common.schema.json#/$defs/Side" },
				coverage: { $ref: "coverage.schema.json" },
			},
		},
		{
			title: "CompleteMessage",
			description: "The last message of an answered request. A result counts only with it.",
			type: "object",
			required: ["type", "requestId", "analyzers"],
			properties: {
				type: { const: "complete" },
				requestId: { $ref: "common.schema.json#/$defs/Id" },
				analyzers: {
					description:
						"The engine first, then each adapter it ran with, then `http` when it linked a call to an API, and `scip` when it used an index.",
					type: "array",
					items: { $ref: "common.schema.json#/$defs/Producer" },
				},
			},
		},
		{
			title: "FailedMessage",
			type: "object",
			required: ["type", "requestId", "message"],
			properties: {
				type: { const: "failed" },
				requestId: { $ref: "common.schema.json#/$defs/Id" },
				message: { $ref: "common.schema.json#/$defs/Text" },
			},
		},
	],
	$defs: {
		IndexContent: {
			title: "IndexContent",
			description:
				"What the request carries of an index. Only `data` has `chunk` messages after it. An index that takes the request's indexes over 128 MiB (134217728 bytes) together is sent as `truncated`.",
			type: "string",
			enum: ["data", "truncated"],
		},
		ByteSpan: {
			title: "ByteSpan",
			description: "A byte range in the original blob.",
			type: "object",
			required: ["start", "end"],
			properties: {
				start: { type: "integer", minimum: 0, maximum: 4294967295, format: "uint32" },
				end: { type: "integer", minimum: 0, maximum: 4294967295, format: "uint32" },
			},
		},
		FileSide: {
			title: "FileSide",
			description: "A file on one side of the comparison.",
			type: "object",
			required: ["fileId", "side"],
			properties: {
				fileId: { $ref: "common.schema.json#/$defs/Id" },
				side: { $ref: "common.schema.json#/$defs/Side" },
			},
		},
		Declaration: {
			title: "Declaration",
			description: "A name a file declares.",
			type: "object",
			required: ["name", "kind", "span"],
			properties: {
				name: { $ref: "common.schema.json#/$defs/Text" },
				kind: { type: "string", enum: ["function", "class", "type", "value", "module"] },
				span: { $ref: "#/$defs/ByteSpan" },
			},
		},
		Reference: {
			title: "Reference",
			description: "A name a file uses from elsewhere, as the file writes it.",
			type: "object",
			required: ["name", "kind", "span"],
			properties: {
				name: { $ref: "common.schema.json#/$defs/Text" },
				kind: { type: "string", enum: ["import", "call"] },
				span: { $ref: "#/$defs/ByteSpan" },
			},
		},
		FileSpan: {
			title: "FileSpan",
			description: "A byte range in a file of the same side.",
			type: "object",
			required: ["fileId", "span"],
			properties: {
				fileId: { $ref: "common.schema.json#/$defs/Id" },
				span: { $ref: "#/$defs/ByteSpan" },
			},
		},
		SpannedEdge: {
			title: "SpannedEdge",
			description:
				"An edge, and where in its source file it comes from. The edge's `anchors` is empty: whoever assembles the snapshot builds the anchors from the spans.",
			type: "object",
			required: ["edge", "spans"],
			properties: {
				edge: { $ref: "common.schema.json#/$defs/DependencyEdge" },
				spans: { type: "array", items: { $ref: "#/$defs/ByteSpan" } },
				via: {
					description:
						"The places in other files that the edge goes through, in order, like an operation of an API specification and then the route that answers it.",
					type: "array",
					items: { $ref: "#/$defs/FileSpan" },
				},
			},
		},
	},
};
const schema33 = { type: "string", minLength: 1 };
const schema34 = { type: "string", pattern: "^[0-9a-f]{40}([0-9a-f]{24})?$" };
const schema37 = { description: "A string with something in it.", type: "string", minLength: 1 };
const schema39 = {
	title: "IndexContent",
	description:
		"What the request carries of an index. Only `data` has `chunk` messages after it. An index that takes the request's indexes over 128 MiB (134217728 bytes) together is sent as `truncated`.",
	type: "string",
	enum: ["data", "truncated"],
};
const schema43 = { type: "string", enum: ["old", "new"] };
const schema59 = {
	title: "ByteSpan",
	description: "A byte range in the original blob.",
	type: "object",
	required: ["start", "end"],
	properties: {
		start: { type: "integer", minimum: 0, maximum: 4294967295, format: "uint32" },
		end: { type: "integer", minimum: 0, maximum: 4294967295, format: "uint32" },
	},
};
const func1 = ucs2length;
const pattern4 = new RegExp("^[0-9a-f]{40}([0-9a-f]{24})?$", "u");
const emptyObj0 = Object.create(null);
const schema54 = {
	title: "Producer",
	description: "The analyzer or adapter that produced a fact.",
	type: "object",
	required: ["id", "version"],
	properties: { id: { $ref: "common.schema.json#/$defs/Id" }, version: { $ref: "#/$defs/Text" } },
};
function validate22(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate22.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.id === undefined && (missing0 = "id")) ||
				(data.version === undefined && (missing0 = "version"))
			) {
				validate22.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.id !== undefined) {
					let data0 = data.id;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate22.errors = [
									{
										instancePath: instancePath + "/id",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate22.errors = [
								{
									instancePath: instancePath + "/id",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.version !== undefined) {
						let data1 = data.version;
						const _errs4 = errors;
						const _errs5 = errors;
						if (errors === _errs5) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									validate22.errors = [
										{
											instancePath: instancePath + "/version",
											schemaPath: "#/$defs/Text/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										},
									];
									return false;
								}
							} else {
								validate22.errors = [
									{
										instancePath: instancePath + "/version",
										schemaPath: "#/$defs/Text/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									},
								];
								return false;
							}
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
				}
			}
		} else {
			validate22.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate22.errors = vErrors;
	return errors === 0;
}
validate22.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{ props: Object.assign(Object.create(emptyObj0), { id: true, version: true }) },
);
const schema57 = {
	title: "Declaration",
	description: "A name a file declares.",
	type: "object",
	required: ["name", "kind", "span"],
	properties: {
		name: { $ref: "common.schema.json#/$defs/Text" },
		kind: { type: "string", enum: ["function", "class", "type", "value", "module"] },
		span: { $ref: "#/$defs/ByteSpan" },
	},
};
function validate24(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate24.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.name === undefined && (missing0 = "name")) ||
				(data.kind === undefined && (missing0 = "kind")) ||
				(data.span === undefined && (missing0 = "span"))
			) {
				validate24.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.name !== undefined) {
					let data0 = data.name;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate24.errors = [
									{
										instancePath: instancePath + "/name",
										schemaPath: "common.schema.json#/$defs/Text/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate24.errors = [
								{
									instancePath: instancePath + "/name",
									schemaPath: "common.schema.json#/$defs/Text/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.kind !== undefined) {
						let data1 = data.kind;
						const _errs4 = errors;
						if (typeof data1 !== "string") {
							validate24.errors = [
								{
									instancePath: instancePath + "/kind",
									schemaPath: "#/properties/kind/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
						if (!(
							data1 === "function" ||
							data1 === "class" ||
							data1 === "type" ||
							data1 === "value" ||
							data1 === "module"
						)) {
							validate24.errors = [
								{
									instancePath: instancePath + "/kind",
									schemaPath: "#/properties/kind/enum",
									keyword: "enum",
									params: { allowedValues: schema57.properties.kind.enum },
									message: "must be equal to one of the allowed values",
								},
							];
							return false;
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.span !== undefined) {
							let data2 = data.span;
							const _errs6 = errors;
							const _errs7 = errors;
							if (errors === _errs7) {
								if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
									let missing1;
									if (
										(data2.start === undefined && (missing1 = "start")) ||
										(data2.end === undefined && (missing1 = "end"))
									) {
										validate24.errors = [
											{
												instancePath: instancePath + "/span",
												schemaPath: "#/$defs/ByteSpan/required",
												keyword: "required",
												params: { missingProperty: missing1 },
												message: "must have required property '" + missing1 + "'",
											},
										];
										return false;
									} else {
										if (data2.start !== undefined) {
											let data3 = data2.start;
											const _errs9 = errors;
											if (!(
												typeof data3 == "number" &&
												!(data3 % 1) &&
												!isNaN(data3) &&
												isFinite(data3)
											)) {
												validate24.errors = [
													{
														instancePath: instancePath + "/span/start",
														schemaPath: "#/$defs/ByteSpan/properties/start/type",
														keyword: "type",
														params: { type: "integer" },
														message: "must be integer",
													},
												];
												return false;
											}
											if (errors === _errs9) {
												if (typeof data3 == "number" && isFinite(data3)) {
													if (data3 > 4294967295 || isNaN(data3)) {
														validate24.errors = [
															{
																instancePath: instancePath + "/span/start",
																schemaPath: "#/$defs/ByteSpan/properties/start/maximum",
																keyword: "maximum",
																params: { comparison: "<=", limit: 4294967295 },
																message: "must be <= 4294967295",
															},
														];
														return false;
													} else {
														if (data3 < 0 || isNaN(data3)) {
															validate24.errors = [
																{
																	instancePath: instancePath + "/span/start",
																	schemaPath: "#/$defs/ByteSpan/properties/start/minimum",
																	keyword: "minimum",
																	params: { comparison: ">=", limit: 0 },
																	message: "must be >= 0",
																},
															];
															return false;
														}
													}
												}
											}
											var valid3 = _errs9 === errors;
										} else {
											var valid3 = true;
										}
										if (valid3) {
											if (data2.end !== undefined) {
												let data4 = data2.end;
												const _errs11 = errors;
												if (!(
													typeof data4 == "number" &&
													!(data4 % 1) &&
													!isNaN(data4) &&
													isFinite(data4)
												)) {
													validate24.errors = [
														{
															instancePath: instancePath + "/span/end",
															schemaPath: "#/$defs/ByteSpan/properties/end/type",
															keyword: "type",
															params: { type: "integer" },
															message: "must be integer",
														},
													];
													return false;
												}
												if (errors === _errs11) {
													if (typeof data4 == "number" && isFinite(data4)) {
														if (data4 > 4294967295 || isNaN(data4)) {
															validate24.errors = [
																{
																	instancePath: instancePath + "/span/end",
																	schemaPath: "#/$defs/ByteSpan/properties/end/maximum",
																	keyword: "maximum",
																	params: { comparison: "<=", limit: 4294967295 },
																	message: "must be <= 4294967295",
																},
															];
															return false;
														} else {
															if (data4 < 0 || isNaN(data4)) {
																validate24.errors = [
																	{
																		instancePath: instancePath + "/span/end",
																		schemaPath: "#/$defs/ByteSpan/properties/end/minimum",
																		keyword: "minimum",
																		params: { comparison: ">=", limit: 0 },
																		message: "must be >= 0",
																	},
																];
																return false;
															}
														}
													}
												}
												var valid3 = _errs11 === errors;
											} else {
												var valid3 = true;
											}
										}
									}
								} else {
									validate24.errors = [
										{
											instancePath: instancePath + "/span",
											schemaPath: "#/$defs/ByteSpan/type",
											keyword: "type",
											params: { type: "object" },
											message: "must be object",
										},
									];
									return false;
								}
							}
							var valid0 = _errs6 === errors;
						} else {
							var valid0 = true;
						}
					}
				}
			}
		} else {
			validate24.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate24.errors = vErrors;
	return errors === 0;
}
validate24.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{ props: Object.assign(Object.create(emptyObj0), { name: true, kind: true, span: true }) },
);
const schema60 = {
	title: "Reference",
	description: "A name a file uses from elsewhere, as the file writes it.",
	type: "object",
	required: ["name", "kind", "span"],
	properties: {
		name: { $ref: "common.schema.json#/$defs/Text" },
		kind: { type: "string", enum: ["import", "call"] },
		span: { $ref: "#/$defs/ByteSpan" },
	},
};
function validate26(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate26.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.name === undefined && (missing0 = "name")) ||
				(data.kind === undefined && (missing0 = "kind")) ||
				(data.span === undefined && (missing0 = "span"))
			) {
				validate26.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.name !== undefined) {
					let data0 = data.name;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate26.errors = [
									{
										instancePath: instancePath + "/name",
										schemaPath: "common.schema.json#/$defs/Text/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate26.errors = [
								{
									instancePath: instancePath + "/name",
									schemaPath: "common.schema.json#/$defs/Text/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.kind !== undefined) {
						let data1 = data.kind;
						const _errs4 = errors;
						if (typeof data1 !== "string") {
							validate26.errors = [
								{
									instancePath: instancePath + "/kind",
									schemaPath: "#/properties/kind/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
						if (!(data1 === "import" || data1 === "call")) {
							validate26.errors = [
								{
									instancePath: instancePath + "/kind",
									schemaPath: "#/properties/kind/enum",
									keyword: "enum",
									params: { allowedValues: schema60.properties.kind.enum },
									message: "must be equal to one of the allowed values",
								},
							];
							return false;
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.span !== undefined) {
							let data2 = data.span;
							const _errs6 = errors;
							const _errs7 = errors;
							if (errors === _errs7) {
								if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
									let missing1;
									if (
										(data2.start === undefined && (missing1 = "start")) ||
										(data2.end === undefined && (missing1 = "end"))
									) {
										validate26.errors = [
											{
												instancePath: instancePath + "/span",
												schemaPath: "#/$defs/ByteSpan/required",
												keyword: "required",
												params: { missingProperty: missing1 },
												message: "must have required property '" + missing1 + "'",
											},
										];
										return false;
									} else {
										if (data2.start !== undefined) {
											let data3 = data2.start;
											const _errs9 = errors;
											if (!(
												typeof data3 == "number" &&
												!(data3 % 1) &&
												!isNaN(data3) &&
												isFinite(data3)
											)) {
												validate26.errors = [
													{
														instancePath: instancePath + "/span/start",
														schemaPath: "#/$defs/ByteSpan/properties/start/type",
														keyword: "type",
														params: { type: "integer" },
														message: "must be integer",
													},
												];
												return false;
											}
											if (errors === _errs9) {
												if (typeof data3 == "number" && isFinite(data3)) {
													if (data3 > 4294967295 || isNaN(data3)) {
														validate26.errors = [
															{
																instancePath: instancePath + "/span/start",
																schemaPath: "#/$defs/ByteSpan/properties/start/maximum",
																keyword: "maximum",
																params: { comparison: "<=", limit: 4294967295 },
																message: "must be <= 4294967295",
															},
														];
														return false;
													} else {
														if (data3 < 0 || isNaN(data3)) {
															validate26.errors = [
																{
																	instancePath: instancePath + "/span/start",
																	schemaPath: "#/$defs/ByteSpan/properties/start/minimum",
																	keyword: "minimum",
																	params: { comparison: ">=", limit: 0 },
																	message: "must be >= 0",
																},
															];
															return false;
														}
													}
												}
											}
											var valid3 = _errs9 === errors;
										} else {
											var valid3 = true;
										}
										if (valid3) {
											if (data2.end !== undefined) {
												let data4 = data2.end;
												const _errs11 = errors;
												if (!(
													typeof data4 == "number" &&
													!(data4 % 1) &&
													!isNaN(data4) &&
													isFinite(data4)
												)) {
													validate26.errors = [
														{
															instancePath: instancePath + "/span/end",
															schemaPath: "#/$defs/ByteSpan/properties/end/type",
															keyword: "type",
															params: { type: "integer" },
															message: "must be integer",
														},
													];
													return false;
												}
												if (errors === _errs11) {
													if (typeof data4 == "number" && isFinite(data4)) {
														if (data4 > 4294967295 || isNaN(data4)) {
															validate26.errors = [
																{
																	instancePath: instancePath + "/span/end",
																	schemaPath: "#/$defs/ByteSpan/properties/end/maximum",
																	keyword: "maximum",
																	params: { comparison: "<=", limit: 4294967295 },
																	message: "must be <= 4294967295",
																},
															];
															return false;
														} else {
															if (data4 < 0 || isNaN(data4)) {
																validate26.errors = [
																	{
																		instancePath: instancePath + "/span/end",
																		schemaPath: "#/$defs/ByteSpan/properties/end/minimum",
																		keyword: "minimum",
																		params: { comparison: ">=", limit: 0 },
																		message: "must be >= 0",
																	},
																];
																return false;
															}
														}
													}
												}
												var valid3 = _errs11 === errors;
											} else {
												var valid3 = true;
											}
										}
									}
								} else {
									validate26.errors = [
										{
											instancePath: instancePath + "/span",
											schemaPath: "#/$defs/ByteSpan/type",
											keyword: "type",
											params: { type: "object" },
											message: "must be object",
										},
									];
									return false;
								}
							}
							var valid0 = _errs6 === errors;
						} else {
							var valid0 = true;
						}
					}
				}
			}
		} else {
			validate26.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate26.errors = vErrors;
	return errors === 0;
}
validate26.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{ props: Object.assign(Object.create(emptyObj0), { name: true, kind: true, span: true }) },
);
const schema63 = {
	title: "SpannedEdge",
	description:
		"An edge, and where in its source file it comes from. The edge's `anchors` is empty: whoever assembles the snapshot builds the anchors from the spans.",
	type: "object",
	required: ["edge", "spans"],
	properties: {
		edge: { $ref: "common.schema.json#/$defs/DependencyEdge" },
		spans: { type: "array", items: { $ref: "#/$defs/ByteSpan" } },
		via: {
			description:
				"The places in other files that the edge goes through, in order, like an operation of an API specification and then the route that answers it.",
			type: "array",
			items: { $ref: "#/$defs/FileSpan" },
		},
	},
};
const schema64 = {
	title: "DependencyEdge",
	description:
		"One directed relationship from a file, kept apart from any review path's narrative steps.",
	type: "object",
	required: ["id", "kind", "sourceFileId", "target", "status", "producer", "anchors"],
	properties: {
		id: { $ref: "common.schema.json#/$defs/Id" },
		kind: {
			type: "string",
			enum: [
				"imports",
				"calls",
				"implements",
				"extends",
				"publishes",
				"subscribes",
				"http",
				"grpc",
				"reads",
				"writes",
				"configures",
			],
		},
		sourceFileId: { $ref: "common.schema.json#/$defs/Id" },
		target: {
			oneOf: [
				{
					title: "FileEdgeTarget",
					type: "object",
					required: ["kind", "fileId"],
					properties: { kind: { const: "file" }, fileId: { $ref: "common.schema.json#/$defs/Id" } },
				},
				{
					title: "UnresolvedEdgeTarget",
					type: "object",
					required: ["kind", "reference"],
					properties: { kind: { const: "unresolved" }, reference: { $ref: "#/$defs/Text" } },
				},
			],
		},
		status: { $ref: "#/$defs/DependencyEdgeStatus" },
		oldStatus: {
			description:
				"The edge's status on the base, only where it differs from `status`, which is then the head's.",
			$ref: "#/$defs/DependencyEdgeStatus",
		},
		producer: { $ref: "#/$defs/Producer" },
		anchors: {
			description:
				"The places in the source file, then those in each file the relationship goes through.",
			type: "array",
			items: { $ref: "anchor.schema.json" },
		},
	},
};
const schema69 = { type: "string", enum: ["resolved", "unresolved", "candidate"] };
function validate30(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate30.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.id === undefined && (missing0 = "id")) ||
				(data.version === undefined && (missing0 = "version"))
			) {
				validate30.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.id !== undefined) {
					let data0 = data.id;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate30.errors = [
									{
										instancePath: instancePath + "/id",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate30.errors = [
								{
									instancePath: instancePath + "/id",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.version !== undefined) {
						let data1 = data.version;
						const _errs4 = errors;
						const _errs5 = errors;
						if (errors === _errs5) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									validate30.errors = [
										{
											instancePath: instancePath + "/version",
											schemaPath: "#/$defs/Text/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										},
									];
									return false;
								}
							} else {
								validate30.errors = [
									{
										instancePath: instancePath + "/version",
										schemaPath: "#/$defs/Text/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									},
								];
								return false;
							}
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
				}
			}
		} else {
			validate30.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate30.errors = vErrors;
	return errors === 0;
}
validate30.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{ props: Object.assign(Object.create(emptyObj0), { id: true, version: true }) },
);
const schema74 = {
	$schema: "https://json-schema.org/draft/2020-12/schema",
	$id: "anchor.schema.json",
	title: "Anchor",
	description:
		"Where evidence, a comment or a stop attaches. A line range always carries its blob and its context digest.",
	type: "object",
	required: ["comparisonId", "fileId", "blob", "state", "target"],
	properties: {
		comparisonId: { $ref: "common.schema.json#/$defs/Id" },
		fileId: { $ref: "common.schema.json#/$defs/Id" },
		blob: { $ref: "common.schema.json#/$defs/ObjectId" },
		state: { type: "string", enum: ["current", "outdated", "obsolete"] },
		target: {
			oneOf: [
				{
					title: "FileTarget",
					type: "object",
					required: ["kind"],
					properties: { kind: { const: "file" } },
				},
				{
					title: "LinesTarget",
					type: "object",
					required: ["kind", "side", "startLine", "endLine", "contextDigest"],
					properties: {
						kind: { const: "lines" },
						side: { $ref: "common.schema.json#/$defs/Side" },
						startLine: { type: "integer", minimum: 1, maximum: 4294967295, format: "uint32" },
						endLine: { type: "integer", minimum: 1, maximum: 4294967295, format: "uint32" },
						contextDigest: { $ref: "common.schema.json#/$defs/Digest" },
					},
				},
			],
		},
	},
};
const schema79 = { type: "string", pattern: "^sha256:[0-9a-f]{64}$" };
const pattern9 = new RegExp("^sha256:[0-9a-f]{64}$", "u");
function validate32(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	/*# sourceURL="anchor.schema.json" */ let vErrors = null;
	let errors = 0;
	const evaluated0 = validate32.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.comparisonId === undefined && (missing0 = "comparisonId")) ||
				(data.fileId === undefined && (missing0 = "fileId")) ||
				(data.blob === undefined && (missing0 = "blob")) ||
				(data.state === undefined && (missing0 = "state")) ||
				(data.target === undefined && (missing0 = "target"))
			) {
				validate32.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.comparisonId !== undefined) {
					let data0 = data.comparisonId;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate32.errors = [
									{
										instancePath: instancePath + "/comparisonId",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate32.errors = [
								{
									instancePath: instancePath + "/comparisonId",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.fileId !== undefined) {
						let data1 = data.fileId;
						const _errs4 = errors;
						const _errs5 = errors;
						if (errors === _errs5) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									validate32.errors = [
										{
											instancePath: instancePath + "/fileId",
											schemaPath: "common.schema.json#/$defs/Id/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										},
									];
									return false;
								}
							} else {
								validate32.errors = [
									{
										instancePath: instancePath + "/fileId",
										schemaPath: "common.schema.json#/$defs/Id/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									},
								];
								return false;
							}
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.blob !== undefined) {
							let data2 = data.blob;
							const _errs7 = errors;
							const _errs8 = errors;
							if (errors === _errs8) {
								if (typeof data2 === "string") {
									if (!pattern4.test(data2)) {
										validate32.errors = [
											{
												instancePath: instancePath + "/blob",
												schemaPath: "common.schema.json#/$defs/ObjectId/pattern",
												keyword: "pattern",
												params: { pattern: "^[0-9a-f]{40}([0-9a-f]{24})?$" },
												message: 'must match pattern "' + "^[0-9a-f]{40}([0-9a-f]{24})?$" + '"',
											},
										];
										return false;
									}
								} else {
									validate32.errors = [
										{
											instancePath: instancePath + "/blob",
											schemaPath: "common.schema.json#/$defs/ObjectId/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										},
									];
									return false;
								}
							}
							var valid0 = _errs7 === errors;
						} else {
							var valid0 = true;
						}
						if (valid0) {
							if (data.state !== undefined) {
								let data3 = data.state;
								const _errs10 = errors;
								if (typeof data3 !== "string") {
									validate32.errors = [
										{
											instancePath: instancePath + "/state",
											schemaPath: "#/properties/state/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										},
									];
									return false;
								}
								if (!(data3 === "current" || data3 === "outdated" || data3 === "obsolete")) {
									validate32.errors = [
										{
											instancePath: instancePath + "/state",
											schemaPath: "#/properties/state/enum",
											keyword: "enum",
											params: { allowedValues: schema74.properties.state.enum },
											message: "must be equal to one of the allowed values",
										},
									];
									return false;
								}
								var valid0 = _errs10 === errors;
							} else {
								var valid0 = true;
							}
							if (valid0) {
								if (data.target !== undefined) {
									let data4 = data.target;
									const _errs12 = errors;
									const _errs13 = errors;
									let valid4 = false;
									let passing0 = null;
									const _errs14 = errors;
									if (errors === _errs14) {
										if (data4 && typeof data4 == "object" && !Array.isArray(data4)) {
											let missing1;
											if (data4.kind === undefined && (missing1 = "kind")) {
												const err0 = {
													instancePath: instancePath + "/target",
													schemaPath: "#/properties/target/oneOf/0/required",
													keyword: "required",
													params: { missingProperty: missing1 },
													message: "must have required property '" + missing1 + "'",
												};
												if (vErrors === null) {
													vErrors = [err0];
												} else {
													vErrors.push(err0);
												}
												errors++;
											} else {
												if (data4.kind !== undefined) {
													if ("file" !== data4.kind) {
														const err1 = {
															instancePath: instancePath + "/target/kind",
															schemaPath: "#/properties/target/oneOf/0/properties/kind/const",
															keyword: "const",
															params: { allowedValue: "file" },
															message: "must be equal to constant",
														};
														if (vErrors === null) {
															vErrors = [err1];
														} else {
															vErrors.push(err1);
														}
														errors++;
													}
												}
											}
										} else {
											const err2 = {
												instancePath: instancePath + "/target",
												schemaPath: "#/properties/target/oneOf/0/type",
												keyword: "type",
												params: { type: "object" },
												message: "must be object",
											};
											if (vErrors === null) {
												vErrors = [err2];
											} else {
												vErrors.push(err2);
											}
											errors++;
										}
									}
									var _valid0 = _errs14 === errors;
									if (_valid0) {
										valid4 = true;
										passing0 = 0;
										var props0 = Object.create(emptyObj0);
										props0.kind = true;
									}
									const _errs17 = errors;
									if (errors === _errs17) {
										if (data4 && typeof data4 == "object" && !Array.isArray(data4)) {
											let missing2;
											if (
												(data4.kind === undefined && (missing2 = "kind")) ||
												(data4.side === undefined && (missing2 = "side")) ||
												(data4.startLine === undefined && (missing2 = "startLine")) ||
												(data4.endLine === undefined && (missing2 = "endLine")) ||
												(data4.contextDigest === undefined && (missing2 = "contextDigest"))
											) {
												const err3 = {
													instancePath: instancePath + "/target",
													schemaPath: "#/properties/target/oneOf/1/required",
													keyword: "required",
													params: { missingProperty: missing2 },
													message: "must have required property '" + missing2 + "'",
												};
												if (vErrors === null) {
													vErrors = [err3];
												} else {
													vErrors.push(err3);
												}
												errors++;
											} else {
												if (data4.kind !== undefined) {
													const _errs19 = errors;
													if ("lines" !== data4.kind) {
														const err4 = {
															instancePath: instancePath + "/target/kind",
															schemaPath: "#/properties/target/oneOf/1/properties/kind/const",
															keyword: "const",
															params: { allowedValue: "lines" },
															message: "must be equal to constant",
														};
														if (vErrors === null) {
															vErrors = [err4];
														} else {
															vErrors.push(err4);
														}
														errors++;
													}
													var valid6 = _errs19 === errors;
												} else {
													var valid6 = true;
												}
												if (valid6) {
													if (data4.side !== undefined) {
														let data7 = data4.side;
														const _errs20 = errors;
														if (typeof data7 !== "string") {
															const err5 = {
																instancePath: instancePath + "/target/side",
																schemaPath: "common.schema.json#/$defs/Side/type",
																keyword: "type",
																params: { type: "string" },
																message: "must be string",
															};
															if (vErrors === null) {
																vErrors = [err5];
															} else {
																vErrors.push(err5);
															}
															errors++;
														}
														if (!(data7 === "old" || data7 === "new")) {
															const err6 = {
																instancePath: instancePath + "/target/side",
																schemaPath: "common.schema.json#/$defs/Side/enum",
																keyword: "enum",
																params: { allowedValues: schema43.enum },
																message: "must be equal to one of the allowed values",
															};
															if (vErrors === null) {
																vErrors = [err6];
															} else {
																vErrors.push(err6);
															}
															errors++;
														}
														var valid6 = _errs20 === errors;
													} else {
														var valid6 = true;
													}
													if (valid6) {
														if (data4.startLine !== undefined) {
															let data8 = data4.startLine;
															const _errs23 = errors;
															if (!(
																typeof data8 == "number" &&
																!(data8 % 1) &&
																!isNaN(data8) &&
																isFinite(data8)
															)) {
																const err7 = {
																	instancePath: instancePath + "/target/startLine",
																	schemaPath:
																		"#/properties/target/oneOf/1/properties/startLine/type",
																	keyword: "type",
																	params: { type: "integer" },
																	message: "must be integer",
																};
																if (vErrors === null) {
																	vErrors = [err7];
																} else {
																	vErrors.push(err7);
																}
																errors++;
															}
															if (errors === _errs23) {
																if (typeof data8 == "number" && isFinite(data8)) {
																	if (data8 > 4294967295 || isNaN(data8)) {
																		const err8 = {
																			instancePath: instancePath + "/target/startLine",
																			schemaPath:
																				"#/properties/target/oneOf/1/properties/startLine/maximum",
																			keyword: "maximum",
																			params: { comparison: "<=", limit: 4294967295 },
																			message: "must be <= 4294967295",
																		};
																		if (vErrors === null) {
																			vErrors = [err8];
																		} else {
																			vErrors.push(err8);
																		}
																		errors++;
																	} else {
																		if (data8 < 1 || isNaN(data8)) {
																			const err9 = {
																				instancePath: instancePath + "/target/startLine",
																				schemaPath:
																					"#/properties/target/oneOf/1/properties/startLine/minimum",
																				keyword: "minimum",
																				params: { comparison: ">=", limit: 1 },
																				message: "must be >= 1",
																			};
																			if (vErrors === null) {
																				vErrors = [err9];
																			} else {
																				vErrors.push(err9);
																			}
																			errors++;
																		}
																	}
																}
															}
															var valid6 = _errs23 === errors;
														} else {
															var valid6 = true;
														}
														if (valid6) {
															if (data4.endLine !== undefined) {
																let data9 = data4.endLine;
																const _errs25 = errors;
																if (!(
																	typeof data9 == "number" &&
																	!(data9 % 1) &&
																	!isNaN(data9) &&
																	isFinite(data9)
																)) {
																	const err10 = {
																		instancePath: instancePath + "/target/endLine",
																		schemaPath:
																			"#/properties/target/oneOf/1/properties/endLine/type",
																		keyword: "type",
																		params: { type: "integer" },
																		message: "must be integer",
																	};
																	if (vErrors === null) {
																		vErrors = [err10];
																	} else {
																		vErrors.push(err10);
																	}
																	errors++;
																}
																if (errors === _errs25) {
																	if (typeof data9 == "number" && isFinite(data9)) {
																		if (data9 > 4294967295 || isNaN(data9)) {
																			const err11 = {
																				instancePath: instancePath + "/target/endLine",
																				schemaPath:
																					"#/properties/target/oneOf/1/properties/endLine/maximum",
																				keyword: "maximum",
																				params: { comparison: "<=", limit: 4294967295 },
																				message: "must be <= 4294967295",
																			};
																			if (vErrors === null) {
																				vErrors = [err11];
																			} else {
																				vErrors.push(err11);
																			}
																			errors++;
																		} else {
																			if (data9 < 1 || isNaN(data9)) {
																				const err12 = {
																					instancePath: instancePath + "/target/endLine",
																					schemaPath:
																						"#/properties/target/oneOf/1/properties/endLine/minimum",
																					keyword: "minimum",
																					params: { comparison: ">=", limit: 1 },
																					message: "must be >= 1",
																				};
																				if (vErrors === null) {
																					vErrors = [err12];
																				} else {
																					vErrors.push(err12);
																				}
																				errors++;
																			}
																		}
																	}
																}
																var valid6 = _errs25 === errors;
															} else {
																var valid6 = true;
															}
															if (valid6) {
																if (data4.contextDigest !== undefined) {
																	let data10 = data4.contextDigest;
																	const _errs27 = errors;
																	const _errs28 = errors;
																	if (errors === _errs28) {
																		if (typeof data10 === "string") {
																			if (!pattern9.test(data10)) {
																				const err13 = {
																					instancePath: instancePath + "/target/contextDigest",
																					schemaPath: "common.schema.json#/$defs/Digest/pattern",
																					keyword: "pattern",
																					params: { pattern: "^sha256:[0-9a-f]{64}$" },
																					message:
																						'must match pattern "' + "^sha256:[0-9a-f]{64}$" + '"',
																				};
																				if (vErrors === null) {
																					vErrors = [err13];
																				} else {
																					vErrors.push(err13);
																				}
																				errors++;
																			}
																		} else {
																			const err14 = {
																				instancePath: instancePath + "/target/contextDigest",
																				schemaPath: "common.schema.json#/$defs/Digest/type",
																				keyword: "type",
																				params: { type: "string" },
																				message: "must be string",
																			};
																			if (vErrors === null) {
																				vErrors = [err14];
																			} else {
																				vErrors.push(err14);
																			}
																			errors++;
																		}
																	}
																	var valid6 = _errs27 === errors;
																} else {
																	var valid6 = true;
																}
															}
														}
													}
												}
											}
										} else {
											const err15 = {
												instancePath: instancePath + "/target",
												schemaPath: "#/properties/target/oneOf/1/type",
												keyword: "type",
												params: { type: "object" },
												message: "must be object",
											};
											if (vErrors === null) {
												vErrors = [err15];
											} else {
												vErrors.push(err15);
											}
											errors++;
										}
									}
									var _valid0 = _errs17 === errors;
									if (_valid0 && valid4) {
										valid4 = false;
										passing0 = [passing0, 1];
									} else {
										if (_valid0) {
											valid4 = true;
											passing0 = 1;
											if (props0 !== true) {
												props0 = props0 || Object.create(emptyObj0);
												props0.kind = true;
												props0.side = true;
												props0.startLine = true;
												props0.endLine = true;
												props0.contextDigest = true;
											}
										}
									}
									if (!valid4) {
										const err16 = {
											instancePath: instancePath + "/target",
											schemaPath: "#/properties/target/oneOf",
											keyword: "oneOf",
											params: { passingSchemas: passing0 },
											message: "must match exactly one schema in oneOf",
										};
										if (vErrors === null) {
											vErrors = [err16];
										} else {
											vErrors.push(err16);
										}
										errors++;
										validate32.errors = vErrors;
										return false;
									} else {
										errors = _errs13;
										if (vErrors !== null) {
											if (_errs13) {
												vErrors.length = _errs13;
											} else {
												vErrors = null;
											}
										}
									}
									var valid0 = _errs12 === errors;
								} else {
									var valid0 = true;
								}
							}
						}
					}
				}
			}
		} else {
			validate32.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate32.errors = vErrors;
	return errors === 0;
}
validate32.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{
		props: Object.assign(Object.create(emptyObj0), {
			comparisonId: true,
			fileId: true,
			blob: true,
			state: true,
			target: true,
		}),
	},
);
function validate29(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate29.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.id === undefined && (missing0 = "id")) ||
				(data.kind === undefined && (missing0 = "kind")) ||
				(data.sourceFileId === undefined && (missing0 = "sourceFileId")) ||
				(data.target === undefined && (missing0 = "target")) ||
				(data.status === undefined && (missing0 = "status")) ||
				(data.producer === undefined && (missing0 = "producer")) ||
				(data.anchors === undefined && (missing0 = "anchors"))
			) {
				validate29.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.id !== undefined) {
					let data0 = data.id;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate29.errors = [
									{
										instancePath: instancePath + "/id",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate29.errors = [
								{
									instancePath: instancePath + "/id",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.kind !== undefined) {
						let data1 = data.kind;
						const _errs4 = errors;
						if (typeof data1 !== "string") {
							validate29.errors = [
								{
									instancePath: instancePath + "/kind",
									schemaPath: "#/properties/kind/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
						if (!(
							data1 === "imports" ||
							data1 === "calls" ||
							data1 === "implements" ||
							data1 === "extends" ||
							data1 === "publishes" ||
							data1 === "subscribes" ||
							data1 === "http" ||
							data1 === "grpc" ||
							data1 === "reads" ||
							data1 === "writes" ||
							data1 === "configures"
						)) {
							validate29.errors = [
								{
									instancePath: instancePath + "/kind",
									schemaPath: "#/properties/kind/enum",
									keyword: "enum",
									params: { allowedValues: schema64.properties.kind.enum },
									message: "must be equal to one of the allowed values",
								},
							];
							return false;
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.sourceFileId !== undefined) {
							let data2 = data.sourceFileId;
							const _errs6 = errors;
							const _errs7 = errors;
							if (errors === _errs7) {
								if (typeof data2 === "string") {
									if (func1(data2) < 1) {
										validate29.errors = [
											{
												instancePath: instancePath + "/sourceFileId",
												schemaPath: "common.schema.json#/$defs/Id/minLength",
												keyword: "minLength",
												params: { limit: 1 },
												message: "must NOT have fewer than 1 characters",
											},
										];
										return false;
									}
								} else {
									validate29.errors = [
										{
											instancePath: instancePath + "/sourceFileId",
											schemaPath: "common.schema.json#/$defs/Id/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										},
									];
									return false;
								}
							}
							var valid0 = _errs6 === errors;
						} else {
							var valid0 = true;
						}
						if (valid0) {
							if (data.target !== undefined) {
								let data3 = data.target;
								const _errs9 = errors;
								const _errs10 = errors;
								let valid3 = false;
								let passing0 = null;
								const _errs11 = errors;
								if (errors === _errs11) {
									if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
										let missing1;
										if (
											(data3.kind === undefined && (missing1 = "kind")) ||
											(data3.fileId === undefined && (missing1 = "fileId"))
										) {
											const err0 = {
												instancePath: instancePath + "/target",
												schemaPath: "#/properties/target/oneOf/0/required",
												keyword: "required",
												params: { missingProperty: missing1 },
												message: "must have required property '" + missing1 + "'",
											};
											if (vErrors === null) {
												vErrors = [err0];
											} else {
												vErrors.push(err0);
											}
											errors++;
										} else {
											if (data3.kind !== undefined) {
												const _errs13 = errors;
												if ("file" !== data3.kind) {
													const err1 = {
														instancePath: instancePath + "/target/kind",
														schemaPath: "#/properties/target/oneOf/0/properties/kind/const",
														keyword: "const",
														params: { allowedValue: "file" },
														message: "must be equal to constant",
													};
													if (vErrors === null) {
														vErrors = [err1];
													} else {
														vErrors.push(err1);
													}
													errors++;
												}
												var valid4 = _errs13 === errors;
											} else {
												var valid4 = true;
											}
											if (valid4) {
												if (data3.fileId !== undefined) {
													let data5 = data3.fileId;
													const _errs14 = errors;
													const _errs15 = errors;
													if (errors === _errs15) {
														if (typeof data5 === "string") {
															if (func1(data5) < 1) {
																const err2 = {
																	instancePath: instancePath + "/target/fileId",
																	schemaPath: "common.schema.json#/$defs/Id/minLength",
																	keyword: "minLength",
																	params: { limit: 1 },
																	message: "must NOT have fewer than 1 characters",
																};
																if (vErrors === null) {
																	vErrors = [err2];
																} else {
																	vErrors.push(err2);
																}
																errors++;
															}
														} else {
															const err3 = {
																instancePath: instancePath + "/target/fileId",
																schemaPath: "common.schema.json#/$defs/Id/type",
																keyword: "type",
																params: { type: "string" },
																message: "must be string",
															};
															if (vErrors === null) {
																vErrors = [err3];
															} else {
																vErrors.push(err3);
															}
															errors++;
														}
													}
													var valid4 = _errs14 === errors;
												} else {
													var valid4 = true;
												}
											}
										}
									} else {
										const err4 = {
											instancePath: instancePath + "/target",
											schemaPath: "#/properties/target/oneOf/0/type",
											keyword: "type",
											params: { type: "object" },
											message: "must be object",
										};
										if (vErrors === null) {
											vErrors = [err4];
										} else {
											vErrors.push(err4);
										}
										errors++;
									}
								}
								var _valid0 = _errs11 === errors;
								if (_valid0) {
									valid3 = true;
									passing0 = 0;
									var props0 = Object.create(emptyObj0);
									props0.kind = true;
									props0.fileId = true;
								}
								const _errs17 = errors;
								if (errors === _errs17) {
									if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
										let missing2;
										if (
											(data3.kind === undefined && (missing2 = "kind")) ||
											(data3.reference === undefined && (missing2 = "reference"))
										) {
											const err5 = {
												instancePath: instancePath + "/target",
												schemaPath: "#/properties/target/oneOf/1/required",
												keyword: "required",
												params: { missingProperty: missing2 },
												message: "must have required property '" + missing2 + "'",
											};
											if (vErrors === null) {
												vErrors = [err5];
											} else {
												vErrors.push(err5);
											}
											errors++;
										} else {
											if (data3.kind !== undefined) {
												const _errs19 = errors;
												if ("unresolved" !== data3.kind) {
													const err6 = {
														instancePath: instancePath + "/target/kind",
														schemaPath: "#/properties/target/oneOf/1/properties/kind/const",
														keyword: "const",
														params: { allowedValue: "unresolved" },
														message: "must be equal to constant",
													};
													if (vErrors === null) {
														vErrors = [err6];
													} else {
														vErrors.push(err6);
													}
													errors++;
												}
												var valid6 = _errs19 === errors;
											} else {
												var valid6 = true;
											}
											if (valid6) {
												if (data3.reference !== undefined) {
													let data7 = data3.reference;
													const _errs20 = errors;
													const _errs21 = errors;
													if (errors === _errs21) {
														if (typeof data7 === "string") {
															if (func1(data7) < 1) {
																const err7 = {
																	instancePath: instancePath + "/target/reference",
																	schemaPath: "#/$defs/Text/minLength",
																	keyword: "minLength",
																	params: { limit: 1 },
																	message: "must NOT have fewer than 1 characters",
																};
																if (vErrors === null) {
																	vErrors = [err7];
																} else {
																	vErrors.push(err7);
																}
																errors++;
															}
														} else {
															const err8 = {
																instancePath: instancePath + "/target/reference",
																schemaPath: "#/$defs/Text/type",
																keyword: "type",
																params: { type: "string" },
																message: "must be string",
															};
															if (vErrors === null) {
																vErrors = [err8];
															} else {
																vErrors.push(err8);
															}
															errors++;
														}
													}
													var valid6 = _errs20 === errors;
												} else {
													var valid6 = true;
												}
											}
										}
									} else {
										const err9 = {
											instancePath: instancePath + "/target",
											schemaPath: "#/properties/target/oneOf/1/type",
											keyword: "type",
											params: { type: "object" },
											message: "must be object",
										};
										if (vErrors === null) {
											vErrors = [err9];
										} else {
											vErrors.push(err9);
										}
										errors++;
									}
								}
								var _valid0 = _errs17 === errors;
								if (_valid0 && valid3) {
									valid3 = false;
									passing0 = [passing0, 1];
								} else {
									if (_valid0) {
										valid3 = true;
										passing0 = 1;
										if (props0 !== true) {
											props0 = props0 || Object.create(emptyObj0);
											props0.kind = true;
											props0.reference = true;
										}
									}
								}
								if (!valid3) {
									const err10 = {
										instancePath: instancePath + "/target",
										schemaPath: "#/properties/target/oneOf",
										keyword: "oneOf",
										params: { passingSchemas: passing0 },
										message: "must match exactly one schema in oneOf",
									};
									if (vErrors === null) {
										vErrors = [err10];
									} else {
										vErrors.push(err10);
									}
									errors++;
									validate29.errors = vErrors;
									return false;
								} else {
									errors = _errs10;
									if (vErrors !== null) {
										if (_errs10) {
											vErrors.length = _errs10;
										} else {
											vErrors = null;
										}
									}
								}
								var valid0 = _errs9 === errors;
							} else {
								var valid0 = true;
							}
							if (valid0) {
								if (data.status !== undefined) {
									let data8 = data.status;
									const _errs23 = errors;
									if (typeof data8 !== "string") {
										validate29.errors = [
											{
												instancePath: instancePath + "/status",
												schemaPath: "#/$defs/DependencyEdgeStatus/type",
												keyword: "type",
												params: { type: "string" },
												message: "must be string",
											},
										];
										return false;
									}
									if (!(data8 === "resolved" || data8 === "unresolved" || data8 === "candidate")) {
										validate29.errors = [
											{
												instancePath: instancePath + "/status",
												schemaPath: "#/$defs/DependencyEdgeStatus/enum",
												keyword: "enum",
												params: { allowedValues: schema69.enum },
												message: "must be equal to one of the allowed values",
											},
										];
										return false;
									}
									var valid0 = _errs23 === errors;
								} else {
									var valid0 = true;
								}
								if (valid0) {
									if (data.oldStatus !== undefined) {
										let data9 = data.oldStatus;
										const _errs26 = errors;
										if (typeof data9 !== "string") {
											validate29.errors = [
												{
													instancePath: instancePath + "/oldStatus",
													schemaPath: "#/$defs/DependencyEdgeStatus/type",
													keyword: "type",
													params: { type: "string" },
													message: "must be string",
												},
											];
											return false;
										}
										if (!(
											data9 === "resolved" ||
											data9 === "unresolved" ||
											data9 === "candidate"
										)) {
											validate29.errors = [
												{
													instancePath: instancePath + "/oldStatus",
													schemaPath: "#/$defs/DependencyEdgeStatus/enum",
													keyword: "enum",
													params: { allowedValues: schema69.enum },
													message: "must be equal to one of the allowed values",
												},
											];
											return false;
										}
										var valid0 = _errs26 === errors;
									} else {
										var valid0 = true;
									}
									if (valid0) {
										if (data.producer !== undefined) {
											const _errs29 = errors;
											if (
												!validate30(data.producer, {
													instancePath: instancePath + "/producer",
													parentData: data,
													parentDataProperty: "producer",
													rootData,
													dynamicAnchors,
												})
											) {
												vErrors =
													vErrors === null ? validate30.errors : vErrors.concat(validate30.errors);
												errors = vErrors.length;
											}
											var valid0 = _errs29 === errors;
										} else {
											var valid0 = true;
										}
										if (valid0) {
											if (data.anchors !== undefined) {
												let data11 = data.anchors;
												const _errs30 = errors;
												if (errors === _errs30) {
													if (Array.isArray(data11)) {
														var valid10 = true;
														const len0 = data11.length;
														for (let i0 = 0; i0 < len0; i0++) {
															const _errs32 = errors;
															if (
																!validate32(data11[i0], {
																	instancePath: instancePath + "/anchors/" + i0,
																	parentData: data11,
																	parentDataProperty: i0,
																	rootData,
																	dynamicAnchors,
																})
															) {
																vErrors =
																	vErrors === null
																		? validate32.errors
																		: vErrors.concat(validate32.errors);
																errors = vErrors.length;
															}
															var valid10 = _errs32 === errors;
															if (!valid10) {
																break;
															}
														}
													} else {
														validate29.errors = [
															{
																instancePath: instancePath + "/anchors",
																schemaPath: "#/properties/anchors/type",
																keyword: "type",
																params: { type: "array" },
																message: "must be array",
															},
														];
														return false;
													}
												}
												var valid0 = _errs30 === errors;
											} else {
												var valid0 = true;
											}
										}
									}
								}
							}
						}
					}
				}
			}
		} else {
			validate29.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate29.errors = vErrors;
	return errors === 0;
}
validate29.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{
		props: Object.assign(Object.create(emptyObj0), {
			id: true,
			kind: true,
			sourceFileId: true,
			target: true,
			status: true,
			oldStatus: true,
			producer: true,
			anchors: true,
		}),
	},
);
const schema81 = {
	title: "FileSpan",
	description: "A byte range in a file of the same side.",
	type: "object",
	required: ["fileId", "span"],
	properties: {
		fileId: { $ref: "common.schema.json#/$defs/Id" },
		span: { $ref: "#/$defs/ByteSpan" },
	},
};
function validate35(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate35.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.fileId === undefined && (missing0 = "fileId")) ||
				(data.span === undefined && (missing0 = "span"))
			) {
				validate35.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.fileId !== undefined) {
					let data0 = data.fileId;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate35.errors = [
									{
										instancePath: instancePath + "/fileId",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate35.errors = [
								{
									instancePath: instancePath + "/fileId",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.span !== undefined) {
						let data1 = data.span;
						const _errs4 = errors;
						const _errs5 = errors;
						if (errors === _errs5) {
							if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
								let missing1;
								if (
									(data1.start === undefined && (missing1 = "start")) ||
									(data1.end === undefined && (missing1 = "end"))
								) {
									validate35.errors = [
										{
											instancePath: instancePath + "/span",
											schemaPath: "#/$defs/ByteSpan/required",
											keyword: "required",
											params: { missingProperty: missing1 },
											message: "must have required property '" + missing1 + "'",
										},
									];
									return false;
								} else {
									if (data1.start !== undefined) {
										let data2 = data1.start;
										const _errs7 = errors;
										if (!(
											typeof data2 == "number" &&
											!(data2 % 1) &&
											!isNaN(data2) &&
											isFinite(data2)
										)) {
											validate35.errors = [
												{
													instancePath: instancePath + "/span/start",
													schemaPath: "#/$defs/ByteSpan/properties/start/type",
													keyword: "type",
													params: { type: "integer" },
													message: "must be integer",
												},
											];
											return false;
										}
										if (errors === _errs7) {
											if (typeof data2 == "number" && isFinite(data2)) {
												if (data2 > 4294967295 || isNaN(data2)) {
													validate35.errors = [
														{
															instancePath: instancePath + "/span/start",
															schemaPath: "#/$defs/ByteSpan/properties/start/maximum",
															keyword: "maximum",
															params: { comparison: "<=", limit: 4294967295 },
															message: "must be <= 4294967295",
														},
													];
													return false;
												} else {
													if (data2 < 0 || isNaN(data2)) {
														validate35.errors = [
															{
																instancePath: instancePath + "/span/start",
																schemaPath: "#/$defs/ByteSpan/properties/start/minimum",
																keyword: "minimum",
																params: { comparison: ">=", limit: 0 },
																message: "must be >= 0",
															},
														];
														return false;
													}
												}
											}
										}
										var valid3 = _errs7 === errors;
									} else {
										var valid3 = true;
									}
									if (valid3) {
										if (data1.end !== undefined) {
											let data3 = data1.end;
											const _errs9 = errors;
											if (!(
												typeof data3 == "number" &&
												!(data3 % 1) &&
												!isNaN(data3) &&
												isFinite(data3)
											)) {
												validate35.errors = [
													{
														instancePath: instancePath + "/span/end",
														schemaPath: "#/$defs/ByteSpan/properties/end/type",
														keyword: "type",
														params: { type: "integer" },
														message: "must be integer",
													},
												];
												return false;
											}
											if (errors === _errs9) {
												if (typeof data3 == "number" && isFinite(data3)) {
													if (data3 > 4294967295 || isNaN(data3)) {
														validate35.errors = [
															{
																instancePath: instancePath + "/span/end",
																schemaPath: "#/$defs/ByteSpan/properties/end/maximum",
																keyword: "maximum",
																params: { comparison: "<=", limit: 4294967295 },
																message: "must be <= 4294967295",
															},
														];
														return false;
													} else {
														if (data3 < 0 || isNaN(data3)) {
															validate35.errors = [
																{
																	instancePath: instancePath + "/span/end",
																	schemaPath: "#/$defs/ByteSpan/properties/end/minimum",
																	keyword: "minimum",
																	params: { comparison: ">=", limit: 0 },
																	message: "must be >= 0",
																},
															];
															return false;
														}
													}
												}
											}
											var valid3 = _errs9 === errors;
										} else {
											var valid3 = true;
										}
									}
								}
							} else {
								validate35.errors = [
									{
										instancePath: instancePath + "/span",
										schemaPath: "#/$defs/ByteSpan/type",
										keyword: "type",
										params: { type: "object" },
										message: "must be object",
									},
								];
								return false;
							}
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
				}
			}
		} else {
			validate35.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate35.errors = vErrors;
	return errors === 0;
}
validate35.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{ props: Object.assign(Object.create(emptyObj0), { fileId: true, span: true }) },
);
function validate28(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate28.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.edge === undefined && (missing0 = "edge")) ||
				(data.spans === undefined && (missing0 = "spans"))
			) {
				validate28.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.edge !== undefined) {
					const _errs1 = errors;
					if (
						!validate29(data.edge, {
							instancePath: instancePath + "/edge",
							parentData: data,
							parentDataProperty: "edge",
							rootData,
							dynamicAnchors,
						})
					) {
						vErrors = vErrors === null ? validate29.errors : vErrors.concat(validate29.errors);
						errors = vErrors.length;
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.spans !== undefined) {
						let data1 = data.spans;
						const _errs2 = errors;
						if (errors === _errs2) {
							if (Array.isArray(data1)) {
								var valid1 = true;
								const len0 = data1.length;
								for (let i0 = 0; i0 < len0; i0++) {
									let data2 = data1[i0];
									const _errs4 = errors;
									const _errs5 = errors;
									if (errors === _errs5) {
										if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
											let missing1;
											if (
												(data2.start === undefined && (missing1 = "start")) ||
												(data2.end === undefined && (missing1 = "end"))
											) {
												validate28.errors = [
													{
														instancePath: instancePath + "/spans/" + i0,
														schemaPath: "#/$defs/ByteSpan/required",
														keyword: "required",
														params: { missingProperty: missing1 },
														message: "must have required property '" + missing1 + "'",
													},
												];
												return false;
											} else {
												if (data2.start !== undefined) {
													let data3 = data2.start;
													const _errs7 = errors;
													if (!(
														typeof data3 == "number" &&
														!(data3 % 1) &&
														!isNaN(data3) &&
														isFinite(data3)
													)) {
														validate28.errors = [
															{
																instancePath: instancePath + "/spans/" + i0 + "/start",
																schemaPath: "#/$defs/ByteSpan/properties/start/type",
																keyword: "type",
																params: { type: "integer" },
																message: "must be integer",
															},
														];
														return false;
													}
													if (errors === _errs7) {
														if (typeof data3 == "number" && isFinite(data3)) {
															if (data3 > 4294967295 || isNaN(data3)) {
																validate28.errors = [
																	{
																		instancePath: instancePath + "/spans/" + i0 + "/start",
																		schemaPath: "#/$defs/ByteSpan/properties/start/maximum",
																		keyword: "maximum",
																		params: { comparison: "<=", limit: 4294967295 },
																		message: "must be <= 4294967295",
																	},
																];
																return false;
															} else {
																if (data3 < 0 || isNaN(data3)) {
																	validate28.errors = [
																		{
																			instancePath: instancePath + "/spans/" + i0 + "/start",
																			schemaPath: "#/$defs/ByteSpan/properties/start/minimum",
																			keyword: "minimum",
																			params: { comparison: ">=", limit: 0 },
																			message: "must be >= 0",
																		},
																	];
																	return false;
																}
															}
														}
													}
													var valid3 = _errs7 === errors;
												} else {
													var valid3 = true;
												}
												if (valid3) {
													if (data2.end !== undefined) {
														let data4 = data2.end;
														const _errs9 = errors;
														if (!(
															typeof data4 == "number" &&
															!(data4 % 1) &&
															!isNaN(data4) &&
															isFinite(data4)
														)) {
															validate28.errors = [
																{
																	instancePath: instancePath + "/spans/" + i0 + "/end",
																	schemaPath: "#/$defs/ByteSpan/properties/end/type",
																	keyword: "type",
																	params: { type: "integer" },
																	message: "must be integer",
																},
															];
															return false;
														}
														if (errors === _errs9) {
															if (typeof data4 == "number" && isFinite(data4)) {
																if (data4 > 4294967295 || isNaN(data4)) {
																	validate28.errors = [
																		{
																			instancePath: instancePath + "/spans/" + i0 + "/end",
																			schemaPath: "#/$defs/ByteSpan/properties/end/maximum",
																			keyword: "maximum",
																			params: { comparison: "<=", limit: 4294967295 },
																			message: "must be <= 4294967295",
																		},
																	];
																	return false;
																} else {
																	if (data4 < 0 || isNaN(data4)) {
																		validate28.errors = [
																			{
																				instancePath: instancePath + "/spans/" + i0 + "/end",
																				schemaPath: "#/$defs/ByteSpan/properties/end/minimum",
																				keyword: "minimum",
																				params: { comparison: ">=", limit: 0 },
																				message: "must be >= 0",
																			},
																		];
																		return false;
																	}
																}
															}
														}
														var valid3 = _errs9 === errors;
													} else {
														var valid3 = true;
													}
												}
											}
										} else {
											validate28.errors = [
												{
													instancePath: instancePath + "/spans/" + i0,
													schemaPath: "#/$defs/ByteSpan/type",
													keyword: "type",
													params: { type: "object" },
													message: "must be object",
												},
											];
											return false;
										}
									}
									var valid1 = _errs4 === errors;
									if (!valid1) {
										break;
									}
								}
							} else {
								validate28.errors = [
									{
										instancePath: instancePath + "/spans",
										schemaPath: "#/properties/spans/type",
										keyword: "type",
										params: { type: "array" },
										message: "must be array",
									},
								];
								return false;
							}
						}
						var valid0 = _errs2 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.via !== undefined) {
							let data5 = data.via;
							const _errs11 = errors;
							if (errors === _errs11) {
								if (Array.isArray(data5)) {
									var valid4 = true;
									const len1 = data5.length;
									for (let i1 = 0; i1 < len1; i1++) {
										const _errs13 = errors;
										if (
											!validate35(data5[i1], {
												instancePath: instancePath + "/via/" + i1,
												parentData: data5,
												parentDataProperty: i1,
												rootData,
												dynamicAnchors,
											})
										) {
											vErrors =
												vErrors === null ? validate35.errors : vErrors.concat(validate35.errors);
											errors = vErrors.length;
										}
										var valid4 = _errs13 === errors;
										if (!valid4) {
											break;
										}
									}
								} else {
									validate28.errors = [
										{
											instancePath: instancePath + "/via",
											schemaPath: "#/properties/via/type",
											keyword: "type",
											params: { type: "array" },
											message: "must be array",
										},
									];
									return false;
								}
							}
							var valid0 = _errs11 === errors;
						} else {
							var valid0 = true;
						}
					}
				}
			}
		} else {
			validate28.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate28.errors = vErrors;
	return errors === 0;
}
validate28.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{ props: Object.assign(Object.create(emptyObj0), { edge: true, spans: true, via: true }) },
);
const schema86 = {
	title: "FileSide",
	description: "A file on one side of the comparison.",
	type: "object",
	required: ["fileId", "side"],
	properties: {
		fileId: { $ref: "common.schema.json#/$defs/Id" },
		side: { $ref: "common.schema.json#/$defs/Side" },
	},
};
function validate38(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate38.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.fileId === undefined && (missing0 = "fileId")) ||
				(data.side === undefined && (missing0 = "side"))
			) {
				validate38.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.fileId !== undefined) {
					let data0 = data.fileId;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate38.errors = [
									{
										instancePath: instancePath + "/fileId",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate38.errors = [
								{
									instancePath: instancePath + "/fileId",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.side !== undefined) {
						let data1 = data.side;
						const _errs4 = errors;
						if (typeof data1 !== "string") {
							validate38.errors = [
								{
									instancePath: instancePath + "/side",
									schemaPath: "common.schema.json#/$defs/Side/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
						if (!(data1 === "old" || data1 === "new")) {
							validate38.errors = [
								{
									instancePath: instancePath + "/side",
									schemaPath: "common.schema.json#/$defs/Side/enum",
									keyword: "enum",
									params: { allowedValues: schema43.enum },
									message: "must be equal to one of the allowed values",
								},
							];
							return false;
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
				}
			}
		} else {
			validate38.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate38.errors = vErrors;
	return errors === 0;
}
validate38.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{ props: Object.assign(Object.create(emptyObj0), { fileId: true, side: true }) },
);
const schema92 = {
	$schema: "https://json-schema.org/draft/2020-12/schema",
	$id: "coverage.schema.json",
	title: "Coverage",
	description: "What analysis reached, for one file or one project root.",
	type: "object",
	required: ["scope", "capabilities"],
	properties: {
		scope: {
			oneOf: [
				{
					title: "FileScope",
					type: "object",
					required: ["kind", "fileId"],
					properties: { kind: { const: "file" }, fileId: { $ref: "common.schema.json#/$defs/Id" } },
				},
				{
					title: "RootScope",
					type: "object",
					required: ["kind", "path"],
					properties: { kind: { const: "root" }, path: { type: "string" } },
				},
			],
		},
		capabilities: {
			title: "Capabilities",
			type: "object",
			required: ["repository", "syntax", "semantics", "framework", "verification"],
			properties: {
				repository: { $ref: "#/$defs/Capability" },
				syntax: { $ref: "#/$defs/Capability" },
				semantics: { $ref: "#/$defs/Capability" },
				framework: { $ref: "#/$defs/Capability" },
				verification: { $ref: "#/$defs/Capability" },
			},
		},
	},
	$defs: {
		Capability: {
			oneOf: [
				{
					title: "AvailableCapability",
					type: "object",
					required: ["status"],
					properties: { status: { const: "available" } },
				},
				{
					title: "PartialCapability",
					type: "object",
					required: ["status", "reason"],
					properties: {
						status: { const: "partial" },
						reason: { $ref: "common.schema.json#/$defs/Text" },
					},
				},
				{
					title: "UnavailableCapability",
					type: "object",
					required: ["status", "reason"],
					properties: {
						status: { const: "unavailable" },
						reason: { $ref: "common.schema.json#/$defs/Text" },
					},
				},
			],
		},
	},
};
const schema94 = {
	oneOf: [
		{
			title: "AvailableCapability",
			type: "object",
			required: ["status"],
			properties: { status: { const: "available" } },
		},
		{
			title: "PartialCapability",
			type: "object",
			required: ["status", "reason"],
			properties: {
				status: { const: "partial" },
				reason: { $ref: "common.schema.json#/$defs/Text" },
			},
		},
		{
			title: "UnavailableCapability",
			type: "object",
			required: ["status", "reason"],
			properties: {
				status: { const: "unavailable" },
				reason: { $ref: "common.schema.json#/$defs/Text" },
			},
		},
	],
};
function validate42(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate42.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	const _errs0 = errors;
	let valid0 = false;
	let passing0 = null;
	const _errs1 = errors;
	if (errors === _errs1) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (data.status === undefined && (missing0 = "status")) {
				const err0 = {
					instancePath,
					schemaPath: "#/oneOf/0/required",
					keyword: "required",
					params: { missingProperty: missing0 },
					message: "must have required property '" + missing0 + "'",
				};
				if (vErrors === null) {
					vErrors = [err0];
				} else {
					vErrors.push(err0);
				}
				errors++;
			} else {
				if (data.status !== undefined) {
					if ("available" !== data.status) {
						const err1 = {
							instancePath: instancePath + "/status",
							schemaPath: "#/oneOf/0/properties/status/const",
							keyword: "const",
							params: { allowedValue: "available" },
							message: "must be equal to constant",
						};
						if (vErrors === null) {
							vErrors = [err1];
						} else {
							vErrors.push(err1);
						}
						errors++;
					}
				}
			}
		} else {
			const err2 = {
				instancePath,
				schemaPath: "#/oneOf/0/type",
				keyword: "type",
				params: { type: "object" },
				message: "must be object",
			};
			if (vErrors === null) {
				vErrors = [err2];
			} else {
				vErrors.push(err2);
			}
			errors++;
		}
	}
	var _valid0 = _errs1 === errors;
	if (_valid0) {
		valid0 = true;
		passing0 = 0;
		var props0 = Object.create(emptyObj0);
		props0.status = true;
	}
	const _errs4 = errors;
	if (errors === _errs4) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing1;
			if (
				(data.status === undefined && (missing1 = "status")) ||
				(data.reason === undefined && (missing1 = "reason"))
			) {
				const err3 = {
					instancePath,
					schemaPath: "#/oneOf/1/required",
					keyword: "required",
					params: { missingProperty: missing1 },
					message: "must have required property '" + missing1 + "'",
				};
				if (vErrors === null) {
					vErrors = [err3];
				} else {
					vErrors.push(err3);
				}
				errors++;
			} else {
				if (data.status !== undefined) {
					const _errs6 = errors;
					if ("partial" !== data.status) {
						const err4 = {
							instancePath: instancePath + "/status",
							schemaPath: "#/oneOf/1/properties/status/const",
							keyword: "const",
							params: { allowedValue: "partial" },
							message: "must be equal to constant",
						};
						if (vErrors === null) {
							vErrors = [err4];
						} else {
							vErrors.push(err4);
						}
						errors++;
					}
					var valid2 = _errs6 === errors;
				} else {
					var valid2 = true;
				}
				if (valid2) {
					if (data.reason !== undefined) {
						let data2 = data.reason;
						const _errs7 = errors;
						const _errs8 = errors;
						if (errors === _errs8) {
							if (typeof data2 === "string") {
								if (func1(data2) < 1) {
									const err5 = {
										instancePath: instancePath + "/reason",
										schemaPath: "common.schema.json#/$defs/Text/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									};
									if (vErrors === null) {
										vErrors = [err5];
									} else {
										vErrors.push(err5);
									}
									errors++;
								}
							} else {
								const err6 = {
									instancePath: instancePath + "/reason",
									schemaPath: "common.schema.json#/$defs/Text/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								};
								if (vErrors === null) {
									vErrors = [err6];
								} else {
									vErrors.push(err6);
								}
								errors++;
							}
						}
						var valid2 = _errs7 === errors;
					} else {
						var valid2 = true;
					}
				}
			}
		} else {
			const err7 = {
				instancePath,
				schemaPath: "#/oneOf/1/type",
				keyword: "type",
				params: { type: "object" },
				message: "must be object",
			};
			if (vErrors === null) {
				vErrors = [err7];
			} else {
				vErrors.push(err7);
			}
			errors++;
		}
	}
	var _valid0 = _errs4 === errors;
	if (_valid0 && valid0) {
		valid0 = false;
		passing0 = [passing0, 1];
	} else {
		if (_valid0) {
			valid0 = true;
			passing0 = 1;
			if (props0 !== true) {
				props0 = props0 || Object.create(emptyObj0);
				props0.status = true;
				props0.reason = true;
			}
		}
		const _errs10 = errors;
		if (errors === _errs10) {
			if (data && typeof data == "object" && !Array.isArray(data)) {
				let missing2;
				if (
					(data.status === undefined && (missing2 = "status")) ||
					(data.reason === undefined && (missing2 = "reason"))
				) {
					const err8 = {
						instancePath,
						schemaPath: "#/oneOf/2/required",
						keyword: "required",
						params: { missingProperty: missing2 },
						message: "must have required property '" + missing2 + "'",
					};
					if (vErrors === null) {
						vErrors = [err8];
					} else {
						vErrors.push(err8);
					}
					errors++;
				} else {
					if (data.status !== undefined) {
						const _errs12 = errors;
						if ("unavailable" !== data.status) {
							const err9 = {
								instancePath: instancePath + "/status",
								schemaPath: "#/oneOf/2/properties/status/const",
								keyword: "const",
								params: { allowedValue: "unavailable" },
								message: "must be equal to constant",
							};
							if (vErrors === null) {
								vErrors = [err9];
							} else {
								vErrors.push(err9);
							}
							errors++;
						}
						var valid4 = _errs12 === errors;
					} else {
						var valid4 = true;
					}
					if (valid4) {
						if (data.reason !== undefined) {
							let data4 = data.reason;
							const _errs13 = errors;
							const _errs14 = errors;
							if (errors === _errs14) {
								if (typeof data4 === "string") {
									if (func1(data4) < 1) {
										const err10 = {
											instancePath: instancePath + "/reason",
											schemaPath: "common.schema.json#/$defs/Text/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										};
										if (vErrors === null) {
											vErrors = [err10];
										} else {
											vErrors.push(err10);
										}
										errors++;
									}
								} else {
									const err11 = {
										instancePath: instancePath + "/reason",
										schemaPath: "common.schema.json#/$defs/Text/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									};
									if (vErrors === null) {
										vErrors = [err11];
									} else {
										vErrors.push(err11);
									}
									errors++;
								}
							}
							var valid4 = _errs13 === errors;
						} else {
							var valid4 = true;
						}
					}
				}
			} else {
				const err12 = {
					instancePath,
					schemaPath: "#/oneOf/2/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				};
				if (vErrors === null) {
					vErrors = [err12];
				} else {
					vErrors.push(err12);
				}
				errors++;
			}
		}
		var _valid0 = _errs10 === errors;
		if (_valid0 && valid0) {
			valid0 = false;
			passing0 = [passing0, 2];
		} else {
			if (_valid0) {
				valid0 = true;
				passing0 = 2;
				if (props0 !== true) {
					props0 = props0 || Object.create(emptyObj0);
					props0.status = true;
					props0.reason = true;
				}
			}
		}
	}
	if (!valid0) {
		const err13 = {
			instancePath,
			schemaPath: "#/oneOf",
			keyword: "oneOf",
			params: { passingSchemas: passing0 },
			message: "must match exactly one schema in oneOf",
		};
		if (vErrors === null) {
			vErrors = [err13];
		} else {
			vErrors.push(err13);
		}
		errors++;
		validate42.errors = vErrors;
		return false;
	} else {
		errors = _errs0;
		if (vErrors !== null) {
			if (_errs0) {
				vErrors.length = _errs0;
			} else {
				vErrors = null;
			}
		}
	}
	validate42.errors = vErrors;
	evaluated0.props = props0;
	return errors === 0;
}
validate42.evaluated = { dynamicProps: true, dynamicItems: false };
function validate41(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	/*# sourceURL="coverage.schema.json" */ let vErrors = null;
	let errors = 0;
	const evaluated0 = validate41.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.scope === undefined && (missing0 = "scope")) ||
				(data.capabilities === undefined && (missing0 = "capabilities"))
			) {
				validate41.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.scope !== undefined) {
					let data0 = data.scope;
					const _errs1 = errors;
					const _errs2 = errors;
					let valid1 = false;
					let passing0 = null;
					const _errs3 = errors;
					if (errors === _errs3) {
						if (data0 && typeof data0 == "object" && !Array.isArray(data0)) {
							let missing1;
							if (
								(data0.kind === undefined && (missing1 = "kind")) ||
								(data0.fileId === undefined && (missing1 = "fileId"))
							) {
								const err0 = {
									instancePath: instancePath + "/scope",
									schemaPath: "#/properties/scope/oneOf/0/required",
									keyword: "required",
									params: { missingProperty: missing1 },
									message: "must have required property '" + missing1 + "'",
								};
								if (vErrors === null) {
									vErrors = [err0];
								} else {
									vErrors.push(err0);
								}
								errors++;
							} else {
								if (data0.kind !== undefined) {
									const _errs5 = errors;
									if ("file" !== data0.kind) {
										const err1 = {
											instancePath: instancePath + "/scope/kind",
											schemaPath: "#/properties/scope/oneOf/0/properties/kind/const",
											keyword: "const",
											params: { allowedValue: "file" },
											message: "must be equal to constant",
										};
										if (vErrors === null) {
											vErrors = [err1];
										} else {
											vErrors.push(err1);
										}
										errors++;
									}
									var valid2 = _errs5 === errors;
								} else {
									var valid2 = true;
								}
								if (valid2) {
									if (data0.fileId !== undefined) {
										let data2 = data0.fileId;
										const _errs6 = errors;
										const _errs7 = errors;
										if (errors === _errs7) {
											if (typeof data2 === "string") {
												if (func1(data2) < 1) {
													const err2 = {
														instancePath: instancePath + "/scope/fileId",
														schemaPath: "common.schema.json#/$defs/Id/minLength",
														keyword: "minLength",
														params: { limit: 1 },
														message: "must NOT have fewer than 1 characters",
													};
													if (vErrors === null) {
														vErrors = [err2];
													} else {
														vErrors.push(err2);
													}
													errors++;
												}
											} else {
												const err3 = {
													instancePath: instancePath + "/scope/fileId",
													schemaPath: "common.schema.json#/$defs/Id/type",
													keyword: "type",
													params: { type: "string" },
													message: "must be string",
												};
												if (vErrors === null) {
													vErrors = [err3];
												} else {
													vErrors.push(err3);
												}
												errors++;
											}
										}
										var valid2 = _errs6 === errors;
									} else {
										var valid2 = true;
									}
								}
							}
						} else {
							const err4 = {
								instancePath: instancePath + "/scope",
								schemaPath: "#/properties/scope/oneOf/0/type",
								keyword: "type",
								params: { type: "object" },
								message: "must be object",
							};
							if (vErrors === null) {
								vErrors = [err4];
							} else {
								vErrors.push(err4);
							}
							errors++;
						}
					}
					var _valid0 = _errs3 === errors;
					if (_valid0) {
						valid1 = true;
						passing0 = 0;
						var props0 = Object.create(emptyObj0);
						props0.kind = true;
						props0.fileId = true;
					}
					const _errs9 = errors;
					if (errors === _errs9) {
						if (data0 && typeof data0 == "object" && !Array.isArray(data0)) {
							let missing2;
							if (
								(data0.kind === undefined && (missing2 = "kind")) ||
								(data0.path === undefined && (missing2 = "path"))
							) {
								const err5 = {
									instancePath: instancePath + "/scope",
									schemaPath: "#/properties/scope/oneOf/1/required",
									keyword: "required",
									params: { missingProperty: missing2 },
									message: "must have required property '" + missing2 + "'",
								};
								if (vErrors === null) {
									vErrors = [err5];
								} else {
									vErrors.push(err5);
								}
								errors++;
							} else {
								if (data0.kind !== undefined) {
									const _errs11 = errors;
									if ("root" !== data0.kind) {
										const err6 = {
											instancePath: instancePath + "/scope/kind",
											schemaPath: "#/properties/scope/oneOf/1/properties/kind/const",
											keyword: "const",
											params: { allowedValue: "root" },
											message: "must be equal to constant",
										};
										if (vErrors === null) {
											vErrors = [err6];
										} else {
											vErrors.push(err6);
										}
										errors++;
									}
									var valid4 = _errs11 === errors;
								} else {
									var valid4 = true;
								}
								if (valid4) {
									if (data0.path !== undefined) {
										const _errs12 = errors;
										if (typeof data0.path !== "string") {
											const err7 = {
												instancePath: instancePath + "/scope/path",
												schemaPath: "#/properties/scope/oneOf/1/properties/path/type",
												keyword: "type",
												params: { type: "string" },
												message: "must be string",
											};
											if (vErrors === null) {
												vErrors = [err7];
											} else {
												vErrors.push(err7);
											}
											errors++;
										}
										var valid4 = _errs12 === errors;
									} else {
										var valid4 = true;
									}
								}
							}
						} else {
							const err8 = {
								instancePath: instancePath + "/scope",
								schemaPath: "#/properties/scope/oneOf/1/type",
								keyword: "type",
								params: { type: "object" },
								message: "must be object",
							};
							if (vErrors === null) {
								vErrors = [err8];
							} else {
								vErrors.push(err8);
							}
							errors++;
						}
					}
					var _valid0 = _errs9 === errors;
					if (_valid0 && valid1) {
						valid1 = false;
						passing0 = [passing0, 1];
					} else {
						if (_valid0) {
							valid1 = true;
							passing0 = 1;
							if (props0 !== true) {
								props0 = props0 || Object.create(emptyObj0);
								props0.kind = true;
								props0.path = true;
							}
						}
					}
					if (!valid1) {
						const err9 = {
							instancePath: instancePath + "/scope",
							schemaPath: "#/properties/scope/oneOf",
							keyword: "oneOf",
							params: { passingSchemas: passing0 },
							message: "must match exactly one schema in oneOf",
						};
						if (vErrors === null) {
							vErrors = [err9];
						} else {
							vErrors.push(err9);
						}
						errors++;
						validate41.errors = vErrors;
						return false;
					} else {
						errors = _errs2;
						if (vErrors !== null) {
							if (_errs2) {
								vErrors.length = _errs2;
							} else {
								vErrors = null;
							}
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.capabilities !== undefined) {
						let data5 = data.capabilities;
						const _errs14 = errors;
						if (errors === _errs14) {
							if (data5 && typeof data5 == "object" && !Array.isArray(data5)) {
								let missing3;
								if (
									(data5.repository === undefined && (missing3 = "repository")) ||
									(data5.syntax === undefined && (missing3 = "syntax")) ||
									(data5.semantics === undefined && (missing3 = "semantics")) ||
									(data5.framework === undefined && (missing3 = "framework")) ||
									(data5.verification === undefined && (missing3 = "verification"))
								) {
									validate41.errors = [
										{
											instancePath: instancePath + "/capabilities",
											schemaPath: "#/properties/capabilities/required",
											keyword: "required",
											params: { missingProperty: missing3 },
											message: "must have required property '" + missing3 + "'",
										},
									];
									return false;
								} else {
									if (data5.repository !== undefined) {
										const _errs16 = errors;
										if (
											!validate42(data5.repository, {
												instancePath: instancePath + "/capabilities/repository",
												parentData: data5,
												parentDataProperty: "repository",
												rootData,
												dynamicAnchors,
											})
										) {
											vErrors =
												vErrors === null ? validate42.errors : vErrors.concat(validate42.errors);
											errors = vErrors.length;
										}
										var valid5 = _errs16 === errors;
									} else {
										var valid5 = true;
									}
									if (valid5) {
										if (data5.syntax !== undefined) {
											const _errs17 = errors;
											if (
												!validate42(data5.syntax, {
													instancePath: instancePath + "/capabilities/syntax",
													parentData: data5,
													parentDataProperty: "syntax",
													rootData,
													dynamicAnchors,
												})
											) {
												vErrors =
													vErrors === null ? validate42.errors : vErrors.concat(validate42.errors);
												errors = vErrors.length;
											}
											var valid5 = _errs17 === errors;
										} else {
											var valid5 = true;
										}
										if (valid5) {
											if (data5.semantics !== undefined) {
												const _errs18 = errors;
												if (
													!validate42(data5.semantics, {
														instancePath: instancePath + "/capabilities/semantics",
														parentData: data5,
														parentDataProperty: "semantics",
														rootData,
														dynamicAnchors,
													})
												) {
													vErrors =
														vErrors === null
															? validate42.errors
															: vErrors.concat(validate42.errors);
													errors = vErrors.length;
												}
												var valid5 = _errs18 === errors;
											} else {
												var valid5 = true;
											}
											if (valid5) {
												if (data5.framework !== undefined) {
													const _errs19 = errors;
													if (
														!validate42(data5.framework, {
															instancePath: instancePath + "/capabilities/framework",
															parentData: data5,
															parentDataProperty: "framework",
															rootData,
															dynamicAnchors,
														})
													) {
														vErrors =
															vErrors === null
																? validate42.errors
																: vErrors.concat(validate42.errors);
														errors = vErrors.length;
													}
													var valid5 = _errs19 === errors;
												} else {
													var valid5 = true;
												}
												if (valid5) {
													if (data5.verification !== undefined) {
														const _errs20 = errors;
														if (
															!validate42(data5.verification, {
																instancePath: instancePath + "/capabilities/verification",
																parentData: data5,
																parentDataProperty: "verification",
																rootData,
																dynamicAnchors,
															})
														) {
															vErrors =
																vErrors === null
																	? validate42.errors
																	: vErrors.concat(validate42.errors);
															errors = vErrors.length;
														}
														var valid5 = _errs20 === errors;
													} else {
														var valid5 = true;
													}
												}
											}
										}
									}
								}
							} else {
								validate41.errors = [
									{
										instancePath: instancePath + "/capabilities",
										schemaPath: "#/properties/capabilities/type",
										keyword: "type",
										params: { type: "object" },
										message: "must be object",
									},
								];
								return false;
							}
						}
						var valid0 = _errs14 === errors;
					} else {
						var valid0 = true;
					}
				}
			}
		} else {
			validate41.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate41.errors = vErrors;
	return errors === 0;
}
validate41.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{ props: Object.assign(Object.create(emptyObj0), { scope: true, capabilities: true }) },
);
function validate20(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	/*# sourceURL="analyzer-message.schema.json" */ let vErrors = null;
	let errors = 0;
	const evaluated0 = validate20.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	const _errs0 = errors;
	let valid0 = false;
	let passing0 = null;
	const _errs1 = errors;
	if (errors === _errs1) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.type === undefined && (missing0 = "type")) ||
				(data.requestId === undefined && (missing0 = "requestId")) ||
				(data.protocolVersion === undefined && (missing0 = "protocolVersion")) ||
				(data.base === undefined && (missing0 = "base")) ||
				(data.head === undefined && (missing0 = "head"))
			) {
				const err0 = {
					instancePath,
					schemaPath: "#/oneOf/0/required",
					keyword: "required",
					params: { missingProperty: missing0 },
					message: "must have required property '" + missing0 + "'",
				};
				if (vErrors === null) {
					vErrors = [err0];
				} else {
					vErrors.push(err0);
				}
				errors++;
			} else {
				if (data.type !== undefined) {
					const _errs3 = errors;
					if ("analyze" !== data.type) {
						const err1 = {
							instancePath: instancePath + "/type",
							schemaPath: "#/oneOf/0/properties/type/const",
							keyword: "const",
							params: { allowedValue: "analyze" },
							message: "must be equal to constant",
						};
						if (vErrors === null) {
							vErrors = [err1];
						} else {
							vErrors.push(err1);
						}
						errors++;
					}
					var valid1 = _errs3 === errors;
				} else {
					var valid1 = true;
				}
				if (valid1) {
					if (data.requestId !== undefined) {
						let data1 = data.requestId;
						const _errs4 = errors;
						const _errs5 = errors;
						if (errors === _errs5) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									const err2 = {
										instancePath: instancePath + "/requestId",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									};
									if (vErrors === null) {
										vErrors = [err2];
									} else {
										vErrors.push(err2);
									}
									errors++;
								}
							} else {
								const err3 = {
									instancePath: instancePath + "/requestId",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								};
								if (vErrors === null) {
									vErrors = [err3];
								} else {
									vErrors.push(err3);
								}
								errors++;
							}
						}
						var valid1 = _errs4 === errors;
					} else {
						var valid1 = true;
					}
					if (valid1) {
						if (data.protocolVersion !== undefined) {
							let data2 = data.protocolVersion;
							const _errs7 = errors;
							if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2) && isFinite(data2))) {
								const err4 = {
									instancePath: instancePath + "/protocolVersion",
									schemaPath: "#/oneOf/0/properties/protocolVersion/type",
									keyword: "type",
									params: { type: "integer" },
									message: "must be integer",
								};
								if (vErrors === null) {
									vErrors = [err4];
								} else {
									vErrors.push(err4);
								}
								errors++;
							}
							if (errors === _errs7) {
								if (typeof data2 == "number" && isFinite(data2)) {
									if (data2 > 4294967295 || isNaN(data2)) {
										const err5 = {
											instancePath: instancePath + "/protocolVersion",
											schemaPath: "#/oneOf/0/properties/protocolVersion/maximum",
											keyword: "maximum",
											params: { comparison: "<=", limit: 4294967295 },
											message: "must be <= 4294967295",
										};
										if (vErrors === null) {
											vErrors = [err5];
										} else {
											vErrors.push(err5);
										}
										errors++;
									} else {
										if (data2 < 1 || isNaN(data2)) {
											const err6 = {
												instancePath: instancePath + "/protocolVersion",
												schemaPath: "#/oneOf/0/properties/protocolVersion/minimum",
												keyword: "minimum",
												params: { comparison: ">=", limit: 1 },
												message: "must be >= 1",
											};
											if (vErrors === null) {
												vErrors = [err6];
											} else {
												vErrors.push(err6);
											}
											errors++;
										}
									}
								}
							}
							var valid1 = _errs7 === errors;
						} else {
							var valid1 = true;
						}
						if (valid1) {
							if (data.base !== undefined) {
								let data3 = data.base;
								const _errs9 = errors;
								const _errs10 = errors;
								if (errors === _errs10) {
									if (typeof data3 === "string") {
										if (!pattern4.test(data3)) {
											const err7 = {
												instancePath: instancePath + "/base",
												schemaPath: "common.schema.json#/$defs/ObjectId/pattern",
												keyword: "pattern",
												params: { pattern: "^[0-9a-f]{40}([0-9a-f]{24})?$" },
												message: 'must match pattern "' + "^[0-9a-f]{40}([0-9a-f]{24})?$" + '"',
											};
											if (vErrors === null) {
												vErrors = [err7];
											} else {
												vErrors.push(err7);
											}
											errors++;
										}
									} else {
										const err8 = {
											instancePath: instancePath + "/base",
											schemaPath: "common.schema.json#/$defs/ObjectId/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										};
										if (vErrors === null) {
											vErrors = [err8];
										} else {
											vErrors.push(err8);
										}
										errors++;
									}
								}
								var valid1 = _errs9 === errors;
							} else {
								var valid1 = true;
							}
							if (valid1) {
								if (data.head !== undefined) {
									let data4 = data.head;
									const _errs12 = errors;
									const _errs13 = errors;
									if (errors === _errs13) {
										if (typeof data4 === "string") {
											if (!pattern4.test(data4)) {
												const err9 = {
													instancePath: instancePath + "/head",
													schemaPath: "common.schema.json#/$defs/ObjectId/pattern",
													keyword: "pattern",
													params: { pattern: "^[0-9a-f]{40}([0-9a-f]{24})?$" },
													message: 'must match pattern "' + "^[0-9a-f]{40}([0-9a-f]{24})?$" + '"',
												};
												if (vErrors === null) {
													vErrors = [err9];
												} else {
													vErrors.push(err9);
												}
												errors++;
											}
										} else {
											const err10 = {
												instancePath: instancePath + "/head",
												schemaPath: "common.schema.json#/$defs/ObjectId/type",
												keyword: "type",
												params: { type: "string" },
												message: "must be string",
											};
											if (vErrors === null) {
												vErrors = [err10];
											} else {
												vErrors.push(err10);
											}
											errors++;
										}
									}
									var valid1 = _errs12 === errors;
								} else {
									var valid1 = true;
								}
							}
						}
					}
				}
			}
		} else {
			const err11 = {
				instancePath,
				schemaPath: "#/oneOf/0/type",
				keyword: "type",
				params: { type: "object" },
				message: "must be object",
			};
			if (vErrors === null) {
				vErrors = [err11];
			} else {
				vErrors.push(err11);
			}
			errors++;
		}
	}
	var _valid0 = _errs1 === errors;
	if (_valid0) {
		valid0 = true;
		passing0 = 0;
		var props0 = Object.create(emptyObj0);
		props0.type = true;
		props0.requestId = true;
		props0.protocolVersion = true;
		props0.base = true;
		props0.head = true;
	}
	const _errs15 = errors;
	if (errors === _errs15) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing1;
			if (
				(data.type === undefined && (missing1 = "type")) ||
				(data.requestId === undefined && (missing1 = "requestId")) ||
				(data.name === undefined && (missing1 = "name")) ||
				(data.commit === undefined && (missing1 = "commit")) ||
				(data.content === undefined && (missing1 = "content"))
			) {
				const err12 = {
					instancePath,
					schemaPath: "#/oneOf/1/required",
					keyword: "required",
					params: { missingProperty: missing1 },
					message: "must have required property '" + missing1 + "'",
				};
				if (vErrors === null) {
					vErrors = [err12];
				} else {
					vErrors.push(err12);
				}
				errors++;
			} else {
				if (data.type !== undefined) {
					const _errs17 = errors;
					if ("index" !== data.type) {
						const err13 = {
							instancePath: instancePath + "/type",
							schemaPath: "#/oneOf/1/properties/type/const",
							keyword: "const",
							params: { allowedValue: "index" },
							message: "must be equal to constant",
						};
						if (vErrors === null) {
							vErrors = [err13];
						} else {
							vErrors.push(err13);
						}
						errors++;
					}
					var valid5 = _errs17 === errors;
				} else {
					var valid5 = true;
				}
				if (valid5) {
					if (data.requestId !== undefined) {
						let data6 = data.requestId;
						const _errs18 = errors;
						const _errs19 = errors;
						if (errors === _errs19) {
							if (typeof data6 === "string") {
								if (func1(data6) < 1) {
									const err14 = {
										instancePath: instancePath + "/requestId",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									};
									if (vErrors === null) {
										vErrors = [err14];
									} else {
										vErrors.push(err14);
									}
									errors++;
								}
							} else {
								const err15 = {
									instancePath: instancePath + "/requestId",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								};
								if (vErrors === null) {
									vErrors = [err15];
								} else {
									vErrors.push(err15);
								}
								errors++;
							}
						}
						var valid5 = _errs18 === errors;
					} else {
						var valid5 = true;
					}
					if (valid5) {
						if (data.name !== undefined) {
							let data7 = data.name;
							const _errs21 = errors;
							const _errs22 = errors;
							if (errors === _errs22) {
								if (typeof data7 === "string") {
									if (func1(data7) < 1) {
										const err16 = {
											instancePath: instancePath + "/name",
											schemaPath: "common.schema.json#/$defs/Text/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										};
										if (vErrors === null) {
											vErrors = [err16];
										} else {
											vErrors.push(err16);
										}
										errors++;
									}
								} else {
									const err17 = {
										instancePath: instancePath + "/name",
										schemaPath: "common.schema.json#/$defs/Text/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									};
									if (vErrors === null) {
										vErrors = [err17];
									} else {
										vErrors.push(err17);
									}
									errors++;
								}
							}
							var valid5 = _errs21 === errors;
						} else {
							var valid5 = true;
						}
						if (valid5) {
							if (data.commit !== undefined) {
								let data8 = data.commit;
								const _errs24 = errors;
								const _errs25 = errors;
								let valid8 = false;
								let passing1 = null;
								const _errs26 = errors;
								const _errs27 = errors;
								if (errors === _errs27) {
									if (typeof data8 === "string") {
										if (!pattern4.test(data8)) {
											const err18 = {
												instancePath: instancePath + "/commit",
												schemaPath: "common.schema.json#/$defs/ObjectId/pattern",
												keyword: "pattern",
												params: { pattern: "^[0-9a-f]{40}([0-9a-f]{24})?$" },
												message: 'must match pattern "' + "^[0-9a-f]{40}([0-9a-f]{24})?$" + '"',
											};
											if (vErrors === null) {
												vErrors = [err18];
											} else {
												vErrors.push(err18);
											}
											errors++;
										}
									} else {
										const err19 = {
											instancePath: instancePath + "/commit",
											schemaPath: "common.schema.json#/$defs/ObjectId/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										};
										if (vErrors === null) {
											vErrors = [err19];
										} else {
											vErrors.push(err19);
										}
										errors++;
									}
								}
								var _valid1 = _errs26 === errors;
								if (_valid1) {
									valid8 = true;
									passing1 = 0;
								}
								const _errs29 = errors;
								if (data8 !== null) {
									const err20 = {
										instancePath: instancePath + "/commit",
										schemaPath: "#/oneOf/1/properties/commit/oneOf/1/type",
										keyword: "type",
										params: { type: "null" },
										message: "must be null",
									};
									if (vErrors === null) {
										vErrors = [err20];
									} else {
										vErrors.push(err20);
									}
									errors++;
								}
								var _valid1 = _errs29 === errors;
								if (_valid1 && valid8) {
									valid8 = false;
									passing1 = [passing1, 1];
								} else {
									if (_valid1) {
										valid8 = true;
										passing1 = 1;
									}
								}
								if (!valid8) {
									const err21 = {
										instancePath: instancePath + "/commit",
										schemaPath: "#/oneOf/1/properties/commit/oneOf",
										keyword: "oneOf",
										params: { passingSchemas: passing1 },
										message: "must match exactly one schema in oneOf",
									};
									if (vErrors === null) {
										vErrors = [err21];
									} else {
										vErrors.push(err21);
									}
									errors++;
								} else {
									errors = _errs25;
									if (vErrors !== null) {
										if (_errs25) {
											vErrors.length = _errs25;
										} else {
											vErrors = null;
										}
									}
								}
								var valid5 = _errs24 === errors;
							} else {
								var valid5 = true;
							}
							if (valid5) {
								if (data.content !== undefined) {
									let data9 = data.content;
									const _errs31 = errors;
									if (typeof data9 !== "string") {
										const err22 = {
											instancePath: instancePath + "/content",
											schemaPath: "#/$defs/IndexContent/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										};
										if (vErrors === null) {
											vErrors = [err22];
										} else {
											vErrors.push(err22);
										}
										errors++;
									}
									if (!(data9 === "data" || data9 === "truncated")) {
										const err23 = {
											instancePath: instancePath + "/content",
											schemaPath: "#/$defs/IndexContent/enum",
											keyword: "enum",
											params: { allowedValues: schema39.enum },
											message: "must be equal to one of the allowed values",
										};
										if (vErrors === null) {
											vErrors = [err23];
										} else {
											vErrors.push(err23);
										}
										errors++;
									}
									var valid5 = _errs31 === errors;
								} else {
									var valid5 = true;
								}
							}
						}
					}
				}
			}
		} else {
			const err24 = {
				instancePath,
				schemaPath: "#/oneOf/1/type",
				keyword: "type",
				params: { type: "object" },
				message: "must be object",
			};
			if (vErrors === null) {
				vErrors = [err24];
			} else {
				vErrors.push(err24);
			}
			errors++;
		}
	}
	var _valid0 = _errs15 === errors;
	if (_valid0 && valid0) {
		valid0 = false;
		passing0 = [passing0, 1];
	} else {
		if (_valid0) {
			valid0 = true;
			passing0 = 1;
			if (props0 !== true) {
				props0 = props0 || Object.create(emptyObj0);
				props0.type = true;
				props0.requestId = true;
				props0.name = true;
				props0.commit = true;
				props0.content = true;
			}
		}
		const _errs34 = errors;
		if (errors === _errs34) {
			if (data && typeof data == "object" && !Array.isArray(data)) {
				let missing2;
				if (
					(data.type === undefined && (missing2 = "type")) ||
					(data.requestId === undefined && (missing2 = "requestId")) ||
					(data.index === undefined && (missing2 = "index")) ||
					(data.last === undefined && (missing2 = "last")) ||
					(data.data === undefined && (missing2 = "data"))
				) {
					const err25 = {
						instancePath,
						schemaPath: "#/oneOf/2/required",
						keyword: "required",
						params: { missingProperty: missing2 },
						message: "must have required property '" + missing2 + "'",
					};
					if (vErrors === null) {
						vErrors = [err25];
					} else {
						vErrors.push(err25);
					}
					errors++;
				} else {
					if (data.type !== undefined) {
						const _errs36 = errors;
						if ("chunk" !== data.type) {
							const err26 = {
								instancePath: instancePath + "/type",
								schemaPath: "#/oneOf/2/properties/type/const",
								keyword: "const",
								params: { allowedValue: "chunk" },
								message: "must be equal to constant",
							};
							if (vErrors === null) {
								vErrors = [err26];
							} else {
								vErrors.push(err26);
							}
							errors++;
						}
						var valid11 = _errs36 === errors;
					} else {
						var valid11 = true;
					}
					if (valid11) {
						if (data.requestId !== undefined) {
							let data11 = data.requestId;
							const _errs37 = errors;
							const _errs38 = errors;
							if (errors === _errs38) {
								if (typeof data11 === "string") {
									if (func1(data11) < 1) {
										const err27 = {
											instancePath: instancePath + "/requestId",
											schemaPath: "common.schema.json#/$defs/Id/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										};
										if (vErrors === null) {
											vErrors = [err27];
										} else {
											vErrors.push(err27);
										}
										errors++;
									}
								} else {
									const err28 = {
										instancePath: instancePath + "/requestId",
										schemaPath: "common.schema.json#/$defs/Id/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									};
									if (vErrors === null) {
										vErrors = [err28];
									} else {
										vErrors.push(err28);
									}
									errors++;
								}
							}
							var valid11 = _errs37 === errors;
						} else {
							var valid11 = true;
						}
						if (valid11) {
							if (data.index !== undefined) {
								let data12 = data.index;
								const _errs40 = errors;
								if (!(
									typeof data12 == "number" &&
									!(data12 % 1) &&
									!isNaN(data12) &&
									isFinite(data12)
								)) {
									const err29 = {
										instancePath: instancePath + "/index",
										schemaPath: "#/oneOf/2/properties/index/type",
										keyword: "type",
										params: { type: "integer" },
										message: "must be integer",
									};
									if (vErrors === null) {
										vErrors = [err29];
									} else {
										vErrors.push(err29);
									}
									errors++;
								}
								if (errors === _errs40) {
									if (typeof data12 == "number" && isFinite(data12)) {
										if (data12 > 4294967295 || isNaN(data12)) {
											const err30 = {
												instancePath: instancePath + "/index",
												schemaPath: "#/oneOf/2/properties/index/maximum",
												keyword: "maximum",
												params: { comparison: "<=", limit: 4294967295 },
												message: "must be <= 4294967295",
											};
											if (vErrors === null) {
												vErrors = [err30];
											} else {
												vErrors.push(err30);
											}
											errors++;
										} else {
											if (data12 < 0 || isNaN(data12)) {
												const err31 = {
													instancePath: instancePath + "/index",
													schemaPath: "#/oneOf/2/properties/index/minimum",
													keyword: "minimum",
													params: { comparison: ">=", limit: 0 },
													message: "must be >= 0",
												};
												if (vErrors === null) {
													vErrors = [err31];
												} else {
													vErrors.push(err31);
												}
												errors++;
											}
										}
									}
								}
								var valid11 = _errs40 === errors;
							} else {
								var valid11 = true;
							}
							if (valid11) {
								if (data.last !== undefined) {
									const _errs42 = errors;
									if (typeof data.last !== "boolean") {
										const err32 = {
											instancePath: instancePath + "/last",
											schemaPath: "#/oneOf/2/properties/last/type",
											keyword: "type",
											params: { type: "boolean" },
											message: "must be boolean",
										};
										if (vErrors === null) {
											vErrors = [err32];
										} else {
											vErrors.push(err32);
										}
										errors++;
									}
									var valid11 = _errs42 === errors;
								} else {
									var valid11 = true;
								}
								if (valid11) {
									if (data.data !== undefined) {
										const _errs44 = errors;
										if (typeof data.data !== "string") {
											const err33 = {
												instancePath: instancePath + "/data",
												schemaPath: "#/oneOf/2/properties/data/type",
												keyword: "type",
												params: { type: "string" },
												message: "must be string",
											};
											if (vErrors === null) {
												vErrors = [err33];
											} else {
												vErrors.push(err33);
											}
											errors++;
										}
										var valid11 = _errs44 === errors;
									} else {
										var valid11 = true;
									}
								}
							}
						}
					}
				}
			} else {
				const err34 = {
					instancePath,
					schemaPath: "#/oneOf/2/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				};
				if (vErrors === null) {
					vErrors = [err34];
				} else {
					vErrors.push(err34);
				}
				errors++;
			}
		}
		var _valid0 = _errs34 === errors;
		if (_valid0 && valid0) {
			valid0 = false;
			passing0 = [passing0, 2];
		} else {
			if (_valid0) {
				valid0 = true;
				passing0 = 2;
				if (props0 !== true) {
					props0 = props0 || Object.create(emptyObj0);
					props0.type = true;
					props0.requestId = true;
					props0.index = true;
					props0.last = true;
					props0.data = true;
				}
			}
			const _errs46 = errors;
			if (errors === _errs46) {
				if (data && typeof data == "object" && !Array.isArray(data)) {
					let missing3;
					if (
						(data.type === undefined && (missing3 = "type")) ||
						(data.requestId === undefined && (missing3 = "requestId")) ||
						(data.fileId === undefined && (missing3 = "fileId")) ||
						(data.side === undefined && (missing3 = "side")) ||
						(data.path === undefined && (missing3 = "path")) ||
						(data.blob === undefined && (missing3 = "blob")) ||
						(data.content === undefined && (missing3 = "content"))
					) {
						const err35 = {
							instancePath,
							schemaPath: "#/oneOf/3/required",
							keyword: "required",
							params: { missingProperty: missing3 },
							message: "must have required property '" + missing3 + "'",
						};
						if (vErrors === null) {
							vErrors = [err35];
						} else {
							vErrors.push(err35);
						}
						errors++;
					} else {
						if (data.type !== undefined) {
							const _errs48 = errors;
							if ("file" !== data.type) {
								const err36 = {
									instancePath: instancePath + "/type",
									schemaPath: "#/oneOf/3/properties/type/const",
									keyword: "const",
									params: { allowedValue: "file" },
									message: "must be equal to constant",
								};
								if (vErrors === null) {
									vErrors = [err36];
								} else {
									vErrors.push(err36);
								}
								errors++;
							}
							var valid13 = _errs48 === errors;
						} else {
							var valid13 = true;
						}
						if (valid13) {
							if (data.requestId !== undefined) {
								let data16 = data.requestId;
								const _errs49 = errors;
								const _errs50 = errors;
								if (errors === _errs50) {
									if (typeof data16 === "string") {
										if (func1(data16) < 1) {
											const err37 = {
												instancePath: instancePath + "/requestId",
												schemaPath: "common.schema.json#/$defs/Id/minLength",
												keyword: "minLength",
												params: { limit: 1 },
												message: "must NOT have fewer than 1 characters",
											};
											if (vErrors === null) {
												vErrors = [err37];
											} else {
												vErrors.push(err37);
											}
											errors++;
										}
									} else {
										const err38 = {
											instancePath: instancePath + "/requestId",
											schemaPath: "common.schema.json#/$defs/Id/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										};
										if (vErrors === null) {
											vErrors = [err38];
										} else {
											vErrors.push(err38);
										}
										errors++;
									}
								}
								var valid13 = _errs49 === errors;
							} else {
								var valid13 = true;
							}
							if (valid13) {
								if (data.fileId !== undefined) {
									let data17 = data.fileId;
									const _errs52 = errors;
									const _errs53 = errors;
									if (errors === _errs53) {
										if (typeof data17 === "string") {
											if (func1(data17) < 1) {
												const err39 = {
													instancePath: instancePath + "/fileId",
													schemaPath: "common.schema.json#/$defs/Id/minLength",
													keyword: "minLength",
													params: { limit: 1 },
													message: "must NOT have fewer than 1 characters",
												};
												if (vErrors === null) {
													vErrors = [err39];
												} else {
													vErrors.push(err39);
												}
												errors++;
											}
										} else {
											const err40 = {
												instancePath: instancePath + "/fileId",
												schemaPath: "common.schema.json#/$defs/Id/type",
												keyword: "type",
												params: { type: "string" },
												message: "must be string",
											};
											if (vErrors === null) {
												vErrors = [err40];
											} else {
												vErrors.push(err40);
											}
											errors++;
										}
									}
									var valid13 = _errs52 === errors;
								} else {
									var valid13 = true;
								}
								if (valid13) {
									if (data.side !== undefined) {
										let data18 = data.side;
										const _errs55 = errors;
										if (typeof data18 !== "string") {
											const err41 = {
												instancePath: instancePath + "/side",
												schemaPath: "common.schema.json#/$defs/Side/type",
												keyword: "type",
												params: { type: "string" },
												message: "must be string",
											};
											if (vErrors === null) {
												vErrors = [err41];
											} else {
												vErrors.push(err41);
											}
											errors++;
										}
										if (!(data18 === "old" || data18 === "new")) {
											const err42 = {
												instancePath: instancePath + "/side",
												schemaPath: "common.schema.json#/$defs/Side/enum",
												keyword: "enum",
												params: { allowedValues: schema43.enum },
												message: "must be equal to one of the allowed values",
											};
											if (vErrors === null) {
												vErrors = [err42];
											} else {
												vErrors.push(err42);
											}
											errors++;
										}
										var valid13 = _errs55 === errors;
									} else {
										var valid13 = true;
									}
									if (valid13) {
										if (data.path !== undefined) {
											let data19 = data.path;
											const _errs58 = errors;
											const _errs59 = errors;
											if (errors === _errs59) {
												if (typeof data19 === "string") {
													if (func1(data19) < 1) {
														const err43 = {
															instancePath: instancePath + "/path",
															schemaPath: "common.schema.json#/$defs/Text/minLength",
															keyword: "minLength",
															params: { limit: 1 },
															message: "must NOT have fewer than 1 characters",
														};
														if (vErrors === null) {
															vErrors = [err43];
														} else {
															vErrors.push(err43);
														}
														errors++;
													}
												} else {
													const err44 = {
														instancePath: instancePath + "/path",
														schemaPath: "common.schema.json#/$defs/Text/type",
														keyword: "type",
														params: { type: "string" },
														message: "must be string",
													};
													if (vErrors === null) {
														vErrors = [err44];
													} else {
														vErrors.push(err44);
													}
													errors++;
												}
											}
											var valid13 = _errs58 === errors;
										} else {
											var valid13 = true;
										}
										if (valid13) {
											if (data.blob !== undefined) {
												let data20 = data.blob;
												const _errs61 = errors;
												const _errs62 = errors;
												if (errors === _errs62) {
													if (typeof data20 === "string") {
														if (!pattern4.test(data20)) {
															const err45 = {
																instancePath: instancePath + "/blob",
																schemaPath: "common.schema.json#/$defs/ObjectId/pattern",
																keyword: "pattern",
																params: { pattern: "^[0-9a-f]{40}([0-9a-f]{24})?$" },
																message:
																	'must match pattern "' + "^[0-9a-f]{40}([0-9a-f]{24})?$" + '"',
															};
															if (vErrors === null) {
																vErrors = [err45];
															} else {
																vErrors.push(err45);
															}
															errors++;
														}
													} else {
														const err46 = {
															instancePath: instancePath + "/blob",
															schemaPath: "common.schema.json#/$defs/ObjectId/type",
															keyword: "type",
															params: { type: "string" },
															message: "must be string",
														};
														if (vErrors === null) {
															vErrors = [err46];
														} else {
															vErrors.push(err46);
														}
														errors++;
													}
												}
												var valid13 = _errs61 === errors;
											} else {
												var valid13 = true;
											}
											if (valid13) {
												if (data.content !== undefined) {
													let data21 = data.content;
													const _errs64 = errors;
													if (typeof data21 !== "string") {
														const err47 = {
															instancePath: instancePath + "/content",
															schemaPath: "#/oneOf/3/properties/content/type",
															keyword: "type",
															params: { type: "string" },
															message: "must be string",
														};
														if (vErrors === null) {
															vErrors = [err47];
														} else {
															vErrors.push(err47);
														}
														errors++;
													}
													if (!(
														data21 === "text" ||
														data21 === "binary" ||
														data21 === "truncated" ||
														data21 === "inaccessible"
													)) {
														const err48 = {
															instancePath: instancePath + "/content",
															schemaPath: "#/oneOf/3/properties/content/enum",
															keyword: "enum",
															params: { allowedValues: schema31.oneOf[3].properties.content.enum },
															message: "must be equal to one of the allowed values",
														};
														if (vErrors === null) {
															vErrors = [err48];
														} else {
															vErrors.push(err48);
														}
														errors++;
													}
													var valid13 = _errs64 === errors;
												} else {
													var valid13 = true;
												}
											}
										}
									}
								}
							}
						}
					}
				} else {
					const err49 = {
						instancePath,
						schemaPath: "#/oneOf/3/type",
						keyword: "type",
						params: { type: "object" },
						message: "must be object",
					};
					if (vErrors === null) {
						vErrors = [err49];
					} else {
						vErrors.push(err49);
					}
					errors++;
				}
			}
			var _valid0 = _errs46 === errors;
			if (_valid0 && valid0) {
				valid0 = false;
				passing0 = [passing0, 3];
			} else {
				if (_valid0) {
					valid0 = true;
					passing0 = 3;
					if (props0 !== true) {
						props0 = props0 || Object.create(emptyObj0);
						props0.type = true;
						props0.requestId = true;
						props0.fileId = true;
						props0.side = true;
						props0.path = true;
						props0.blob = true;
						props0.content = true;
					}
				}
				const _errs66 = errors;
				if (errors === _errs66) {
					if (data && typeof data == "object" && !Array.isArray(data)) {
						let missing4;
						if (
							(data.type === undefined && (missing4 = "type")) ||
							(data.requestId === undefined && (missing4 = "requestId")) ||
							(data.fileId === undefined && (missing4 = "fileId")) ||
							(data.side === undefined && (missing4 = "side")) ||
							(data.index === undefined && (missing4 = "index")) ||
							(data.last === undefined && (missing4 = "last")) ||
							(data.data === undefined && (missing4 = "data"))
						) {
							const err50 = {
								instancePath,
								schemaPath: "#/oneOf/4/required",
								keyword: "required",
								params: { missingProperty: missing4 },
								message: "must have required property '" + missing4 + "'",
							};
							if (vErrors === null) {
								vErrors = [err50];
							} else {
								vErrors.push(err50);
							}
							errors++;
						} else {
							if (data.type !== undefined) {
								const _errs68 = errors;
								if ("source" !== data.type) {
									const err51 = {
										instancePath: instancePath + "/type",
										schemaPath: "#/oneOf/4/properties/type/const",
										keyword: "const",
										params: { allowedValue: "source" },
										message: "must be equal to constant",
									};
									if (vErrors === null) {
										vErrors = [err51];
									} else {
										vErrors.push(err51);
									}
									errors++;
								}
								var valid19 = _errs68 === errors;
							} else {
								var valid19 = true;
							}
							if (valid19) {
								if (data.requestId !== undefined) {
									let data23 = data.requestId;
									const _errs69 = errors;
									const _errs70 = errors;
									if (errors === _errs70) {
										if (typeof data23 === "string") {
											if (func1(data23) < 1) {
												const err52 = {
													instancePath: instancePath + "/requestId",
													schemaPath: "common.schema.json#/$defs/Id/minLength",
													keyword: "minLength",
													params: { limit: 1 },
													message: "must NOT have fewer than 1 characters",
												};
												if (vErrors === null) {
													vErrors = [err52];
												} else {
													vErrors.push(err52);
												}
												errors++;
											}
										} else {
											const err53 = {
												instancePath: instancePath + "/requestId",
												schemaPath: "common.schema.json#/$defs/Id/type",
												keyword: "type",
												params: { type: "string" },
												message: "must be string",
											};
											if (vErrors === null) {
												vErrors = [err53];
											} else {
												vErrors.push(err53);
											}
											errors++;
										}
									}
									var valid19 = _errs69 === errors;
								} else {
									var valid19 = true;
								}
								if (valid19) {
									if (data.fileId !== undefined) {
										let data24 = data.fileId;
										const _errs72 = errors;
										const _errs73 = errors;
										if (errors === _errs73) {
											if (typeof data24 === "string") {
												if (func1(data24) < 1) {
													const err54 = {
														instancePath: instancePath + "/fileId",
														schemaPath: "common.schema.json#/$defs/Id/minLength",
														keyword: "minLength",
														params: { limit: 1 },
														message: "must NOT have fewer than 1 characters",
													};
													if (vErrors === null) {
														vErrors = [err54];
													} else {
														vErrors.push(err54);
													}
													errors++;
												}
											} else {
												const err55 = {
													instancePath: instancePath + "/fileId",
													schemaPath: "common.schema.json#/$defs/Id/type",
													keyword: "type",
													params: { type: "string" },
													message: "must be string",
												};
												if (vErrors === null) {
													vErrors = [err55];
												} else {
													vErrors.push(err55);
												}
												errors++;
											}
										}
										var valid19 = _errs72 === errors;
									} else {
										var valid19 = true;
									}
									if (valid19) {
										if (data.side !== undefined) {
											let data25 = data.side;
											const _errs75 = errors;
											if (typeof data25 !== "string") {
												const err56 = {
													instancePath: instancePath + "/side",
													schemaPath: "common.schema.json#/$defs/Side/type",
													keyword: "type",
													params: { type: "string" },
													message: "must be string",
												};
												if (vErrors === null) {
													vErrors = [err56];
												} else {
													vErrors.push(err56);
												}
												errors++;
											}
											if (!(data25 === "old" || data25 === "new")) {
												const err57 = {
													instancePath: instancePath + "/side",
													schemaPath: "common.schema.json#/$defs/Side/enum",
													keyword: "enum",
													params: { allowedValues: schema43.enum },
													message: "must be equal to one of the allowed values",
												};
												if (vErrors === null) {
													vErrors = [err57];
												} else {
													vErrors.push(err57);
												}
												errors++;
											}
											var valid19 = _errs75 === errors;
										} else {
											var valid19 = true;
										}
										if (valid19) {
											if (data.index !== undefined) {
												let data26 = data.index;
												const _errs78 = errors;
												if (!(
													typeof data26 == "number" &&
													!(data26 % 1) &&
													!isNaN(data26) &&
													isFinite(data26)
												)) {
													const err58 = {
														instancePath: instancePath + "/index",
														schemaPath: "#/oneOf/4/properties/index/type",
														keyword: "type",
														params: { type: "integer" },
														message: "must be integer",
													};
													if (vErrors === null) {
														vErrors = [err58];
													} else {
														vErrors.push(err58);
													}
													errors++;
												}
												if (errors === _errs78) {
													if (typeof data26 == "number" && isFinite(data26)) {
														if (data26 > 4294967295 || isNaN(data26)) {
															const err59 = {
																instancePath: instancePath + "/index",
																schemaPath: "#/oneOf/4/properties/index/maximum",
																keyword: "maximum",
																params: { comparison: "<=", limit: 4294967295 },
																message: "must be <= 4294967295",
															};
															if (vErrors === null) {
																vErrors = [err59];
															} else {
																vErrors.push(err59);
															}
															errors++;
														} else {
															if (data26 < 0 || isNaN(data26)) {
																const err60 = {
																	instancePath: instancePath + "/index",
																	schemaPath: "#/oneOf/4/properties/index/minimum",
																	keyword: "minimum",
																	params: { comparison: ">=", limit: 0 },
																	message: "must be >= 0",
																};
																if (vErrors === null) {
																	vErrors = [err60];
																} else {
																	vErrors.push(err60);
																}
																errors++;
															}
														}
													}
												}
												var valid19 = _errs78 === errors;
											} else {
												var valid19 = true;
											}
											if (valid19) {
												if (data.last !== undefined) {
													const _errs80 = errors;
													if (typeof data.last !== "boolean") {
														const err61 = {
															instancePath: instancePath + "/last",
															schemaPath: "#/oneOf/4/properties/last/type",
															keyword: "type",
															params: { type: "boolean" },
															message: "must be boolean",
														};
														if (vErrors === null) {
															vErrors = [err61];
														} else {
															vErrors.push(err61);
														}
														errors++;
													}
													var valid19 = _errs80 === errors;
												} else {
													var valid19 = true;
												}
												if (valid19) {
													if (data.data !== undefined) {
														const _errs82 = errors;
														if (typeof data.data !== "string") {
															const err62 = {
																instancePath: instancePath + "/data",
																schemaPath: "#/oneOf/4/properties/data/type",
																keyword: "type",
																params: { type: "string" },
																message: "must be string",
															};
															if (vErrors === null) {
																vErrors = [err62];
															} else {
																vErrors.push(err62);
															}
															errors++;
														}
														var valid19 = _errs82 === errors;
													} else {
														var valid19 = true;
													}
												}
											}
										}
									}
								}
							}
						}
					} else {
						const err63 = {
							instancePath,
							schemaPath: "#/oneOf/4/type",
							keyword: "type",
							params: { type: "object" },
							message: "must be object",
						};
						if (vErrors === null) {
							vErrors = [err63];
						} else {
							vErrors.push(err63);
						}
						errors++;
					}
				}
				var _valid0 = _errs66 === errors;
				if (_valid0 && valid0) {
					valid0 = false;
					passing0 = [passing0, 4];
				} else {
					if (_valid0) {
						valid0 = true;
						passing0 = 4;
						if (props0 !== true) {
							props0 = props0 || Object.create(emptyObj0);
							props0.type = true;
							props0.requestId = true;
							props0.fileId = true;
							props0.side = true;
							props0.index = true;
							props0.last = true;
							props0.data = true;
						}
					}
					const _errs84 = errors;
					if (errors === _errs84) {
						if (data && typeof data == "object" && !Array.isArray(data)) {
							let missing5;
							if (
								(data.type === undefined && (missing5 = "type")) ||
								(data.requestId === undefined && (missing5 = "requestId")) ||
								(data.files === undefined && (missing5 = "files"))
							) {
								const err64 = {
									instancePath,
									schemaPath: "#/oneOf/5/required",
									keyword: "required",
									params: { missingProperty: missing5 },
									message: "must have required property '" + missing5 + "'",
								};
								if (vErrors === null) {
									vErrors = [err64];
								} else {
									vErrors.push(err64);
								}
								errors++;
							} else {
								if (data.type !== undefined) {
									const _errs86 = errors;
									if ("end" !== data.type) {
										const err65 = {
											instancePath: instancePath + "/type",
											schemaPath: "#/oneOf/5/properties/type/const",
											keyword: "const",
											params: { allowedValue: "end" },
											message: "must be equal to constant",
										};
										if (vErrors === null) {
											vErrors = [err65];
										} else {
											vErrors.push(err65);
										}
										errors++;
									}
									var valid23 = _errs86 === errors;
								} else {
									var valid23 = true;
								}
								if (valid23) {
									if (data.requestId !== undefined) {
										let data30 = data.requestId;
										const _errs87 = errors;
										const _errs88 = errors;
										if (errors === _errs88) {
											if (typeof data30 === "string") {
												if (func1(data30) < 1) {
													const err66 = {
														instancePath: instancePath + "/requestId",
														schemaPath: "common.schema.json#/$defs/Id/minLength",
														keyword: "minLength",
														params: { limit: 1 },
														message: "must NOT have fewer than 1 characters",
													};
													if (vErrors === null) {
														vErrors = [err66];
													} else {
														vErrors.push(err66);
													}
													errors++;
												}
											} else {
												const err67 = {
													instancePath: instancePath + "/requestId",
													schemaPath: "common.schema.json#/$defs/Id/type",
													keyword: "type",
													params: { type: "string" },
													message: "must be string",
												};
												if (vErrors === null) {
													vErrors = [err67];
												} else {
													vErrors.push(err67);
												}
												errors++;
											}
										}
										var valid23 = _errs87 === errors;
									} else {
										var valid23 = true;
									}
									if (valid23) {
										if (data.files !== undefined) {
											let data31 = data.files;
											const _errs90 = errors;
											if (!(
												typeof data31 == "number" &&
												!(data31 % 1) &&
												!isNaN(data31) &&
												isFinite(data31)
											)) {
												const err68 = {
													instancePath: instancePath + "/files",
													schemaPath: "#/oneOf/5/properties/files/type",
													keyword: "type",
													params: { type: "integer" },
													message: "must be integer",
												};
												if (vErrors === null) {
													vErrors = [err68];
												} else {
													vErrors.push(err68);
												}
												errors++;
											}
											if (errors === _errs90) {
												if (typeof data31 == "number" && isFinite(data31)) {
													if (data31 > 4294967295 || isNaN(data31)) {
														const err69 = {
															instancePath: instancePath + "/files",
															schemaPath: "#/oneOf/5/properties/files/maximum",
															keyword: "maximum",
															params: { comparison: "<=", limit: 4294967295 },
															message: "must be <= 4294967295",
														};
														if (vErrors === null) {
															vErrors = [err69];
														} else {
															vErrors.push(err69);
														}
														errors++;
													} else {
														if (data31 < 0 || isNaN(data31)) {
															const err70 = {
																instancePath: instancePath + "/files",
																schemaPath: "#/oneOf/5/properties/files/minimum",
																keyword: "minimum",
																params: { comparison: ">=", limit: 0 },
																message: "must be >= 0",
															};
															if (vErrors === null) {
																vErrors = [err70];
															} else {
																vErrors.push(err70);
															}
															errors++;
														}
													}
												}
											}
											var valid23 = _errs90 === errors;
										} else {
											var valid23 = true;
										}
									}
								}
							}
						} else {
							const err71 = {
								instancePath,
								schemaPath: "#/oneOf/5/type",
								keyword: "type",
								params: { type: "object" },
								message: "must be object",
							};
							if (vErrors === null) {
								vErrors = [err71];
							} else {
								vErrors.push(err71);
							}
							errors++;
						}
					}
					var _valid0 = _errs84 === errors;
					if (_valid0 && valid0) {
						valid0 = false;
						passing0 = [passing0, 5];
					} else {
						if (_valid0) {
							valid0 = true;
							passing0 = 5;
							if (props0 !== true) {
								props0 = props0 || Object.create(emptyObj0);
								props0.type = true;
								props0.requestId = true;
								props0.files = true;
							}
						}
						const _errs92 = errors;
						if (errors === _errs92) {
							if (data && typeof data == "object" && !Array.isArray(data)) {
								let missing6;
								if (
									(data.type === undefined && (missing6 = "type")) ||
									(data.requestId === undefined && (missing6 = "requestId"))
								) {
									const err72 = {
										instancePath,
										schemaPath: "#/oneOf/6/required",
										keyword: "required",
										params: { missingProperty: missing6 },
										message: "must have required property '" + missing6 + "'",
									};
									if (vErrors === null) {
										vErrors = [err72];
									} else {
										vErrors.push(err72);
									}
									errors++;
								} else {
									if (data.type !== undefined) {
										const _errs94 = errors;
										if ("cancel" !== data.type) {
											const err73 = {
												instancePath: instancePath + "/type",
												schemaPath: "#/oneOf/6/properties/type/const",
												keyword: "const",
												params: { allowedValue: "cancel" },
												message: "must be equal to constant",
											};
											if (vErrors === null) {
												vErrors = [err73];
											} else {
												vErrors.push(err73);
											}
											errors++;
										}
										var valid25 = _errs94 === errors;
									} else {
										var valid25 = true;
									}
									if (valid25) {
										if (data.requestId !== undefined) {
											let data33 = data.requestId;
											const _errs95 = errors;
											const _errs96 = errors;
											if (errors === _errs96) {
												if (typeof data33 === "string") {
													if (func1(data33) < 1) {
														const err74 = {
															instancePath: instancePath + "/requestId",
															schemaPath: "common.schema.json#/$defs/Id/minLength",
															keyword: "minLength",
															params: { limit: 1 },
															message: "must NOT have fewer than 1 characters",
														};
														if (vErrors === null) {
															vErrors = [err74];
														} else {
															vErrors.push(err74);
														}
														errors++;
													}
												} else {
													const err75 = {
														instancePath: instancePath + "/requestId",
														schemaPath: "common.schema.json#/$defs/Id/type",
														keyword: "type",
														params: { type: "string" },
														message: "must be string",
													};
													if (vErrors === null) {
														vErrors = [err75];
													} else {
														vErrors.push(err75);
													}
													errors++;
												}
											}
											var valid25 = _errs95 === errors;
										} else {
											var valid25 = true;
										}
									}
								}
							} else {
								const err76 = {
									instancePath,
									schemaPath: "#/oneOf/6/type",
									keyword: "type",
									params: { type: "object" },
									message: "must be object",
								};
								if (vErrors === null) {
									vErrors = [err76];
								} else {
									vErrors.push(err76);
								}
								errors++;
							}
						}
						var _valid0 = _errs92 === errors;
						if (_valid0 && valid0) {
							valid0 = false;
							passing0 = [passing0, 6];
						} else {
							if (_valid0) {
								valid0 = true;
								passing0 = 6;
								if (props0 !== true) {
									props0 = props0 || Object.create(emptyObj0);
									props0.type = true;
									props0.requestId = true;
								}
							}
							const _errs98 = errors;
							if (errors === _errs98) {
								if (data && typeof data == "object" && !Array.isArray(data)) {
									let missing7;
									if (
										(data.type === undefined && (missing7 = "type")) ||
										(data.requestId === undefined && (missing7 = "requestId")) ||
										(data.fileId === undefined && (missing7 = "fileId")) ||
										(data.side === undefined && (missing7 = "side")) ||
										(data.producer === undefined && (missing7 = "producer")) ||
										(data.declarations === undefined && (missing7 = "declarations")) ||
										(data.references === undefined && (missing7 = "references")) ||
										(data.edges === undefined && (missing7 = "edges"))
									) {
										const err77 = {
											instancePath,
											schemaPath: "#/oneOf/7/required",
											keyword: "required",
											params: { missingProperty: missing7 },
											message: "must have required property '" + missing7 + "'",
										};
										if (vErrors === null) {
											vErrors = [err77];
										} else {
											vErrors.push(err77);
										}
										errors++;
									} else {
										if (data.type !== undefined) {
											const _errs100 = errors;
											if ("facts" !== data.type) {
												const err78 = {
													instancePath: instancePath + "/type",
													schemaPath: "#/oneOf/7/properties/type/const",
													keyword: "const",
													params: { allowedValue: "facts" },
													message: "must be equal to constant",
												};
												if (vErrors === null) {
													vErrors = [err78];
												} else {
													vErrors.push(err78);
												}
												errors++;
											}
											var valid27 = _errs100 === errors;
										} else {
											var valid27 = true;
										}
										if (valid27) {
											if (data.requestId !== undefined) {
												let data35 = data.requestId;
												const _errs101 = errors;
												const _errs102 = errors;
												if (errors === _errs102) {
													if (typeof data35 === "string") {
														if (func1(data35) < 1) {
															const err79 = {
																instancePath: instancePath + "/requestId",
																schemaPath: "common.schema.json#/$defs/Id/minLength",
																keyword: "minLength",
																params: { limit: 1 },
																message: "must NOT have fewer than 1 characters",
															};
															if (vErrors === null) {
																vErrors = [err79];
															} else {
																vErrors.push(err79);
															}
															errors++;
														}
													} else {
														const err80 = {
															instancePath: instancePath + "/requestId",
															schemaPath: "common.schema.json#/$defs/Id/type",
															keyword: "type",
															params: { type: "string" },
															message: "must be string",
														};
														if (vErrors === null) {
															vErrors = [err80];
														} else {
															vErrors.push(err80);
														}
														errors++;
													}
												}
												var valid27 = _errs101 === errors;
											} else {
												var valid27 = true;
											}
											if (valid27) {
												if (data.fileId !== undefined) {
													let data36 = data.fileId;
													const _errs104 = errors;
													const _errs105 = errors;
													if (errors === _errs105) {
														if (typeof data36 === "string") {
															if (func1(data36) < 1) {
																const err81 = {
																	instancePath: instancePath + "/fileId",
																	schemaPath: "common.schema.json#/$defs/Id/minLength",
																	keyword: "minLength",
																	params: { limit: 1 },
																	message: "must NOT have fewer than 1 characters",
																};
																if (vErrors === null) {
																	vErrors = [err81];
																} else {
																	vErrors.push(err81);
																}
																errors++;
															}
														} else {
															const err82 = {
																instancePath: instancePath + "/fileId",
																schemaPath: "common.schema.json#/$defs/Id/type",
																keyword: "type",
																params: { type: "string" },
																message: "must be string",
															};
															if (vErrors === null) {
																vErrors = [err82];
															} else {
																vErrors.push(err82);
															}
															errors++;
														}
													}
													var valid27 = _errs104 === errors;
												} else {
													var valid27 = true;
												}
												if (valid27) {
													if (data.side !== undefined) {
														let data37 = data.side;
														const _errs107 = errors;
														if (typeof data37 !== "string") {
															const err83 = {
																instancePath: instancePath + "/side",
																schemaPath: "common.schema.json#/$defs/Side/type",
																keyword: "type",
																params: { type: "string" },
																message: "must be string",
															};
															if (vErrors === null) {
																vErrors = [err83];
															} else {
																vErrors.push(err83);
															}
															errors++;
														}
														if (!(data37 === "old" || data37 === "new")) {
															const err84 = {
																instancePath: instancePath + "/side",
																schemaPath: "common.schema.json#/$defs/Side/enum",
																keyword: "enum",
																params: { allowedValues: schema43.enum },
																message: "must be equal to one of the allowed values",
															};
															if (vErrors === null) {
																vErrors = [err84];
															} else {
																vErrors.push(err84);
															}
															errors++;
														}
														var valid27 = _errs107 === errors;
													} else {
														var valid27 = true;
													}
													if (valid27) {
														if (data.producer !== undefined) {
															const _errs110 = errors;
															if (
																!validate22(data.producer, {
																	instancePath: instancePath + "/producer",
																	parentData: data,
																	parentDataProperty: "producer",
																	rootData,
																	dynamicAnchors,
																})
															) {
																vErrors =
																	vErrors === null
																		? validate22.errors
																		: vErrors.concat(validate22.errors);
																errors = vErrors.length;
															}
															var valid27 = _errs110 === errors;
														} else {
															var valid27 = true;
														}
														if (valid27) {
															if (data.declarations !== undefined) {
																let data39 = data.declarations;
																const _errs111 = errors;
																if (errors === _errs111) {
																	if (Array.isArray(data39)) {
																		var valid31 = true;
																		const len0 = data39.length;
																		for (let i0 = 0; i0 < len0; i0++) {
																			const _errs113 = errors;
																			if (
																				!validate24(data39[i0], {
																					instancePath: instancePath + "/declarations/" + i0,
																					parentData: data39,
																					parentDataProperty: i0,
																					rootData,
																					dynamicAnchors,
																				})
																			) {
																				vErrors =
																					vErrors === null
																						? validate24.errors
																						: vErrors.concat(validate24.errors);
																				errors = vErrors.length;
																			}
																			var valid31 = _errs113 === errors;
																			if (!valid31) {
																				break;
																			}
																		}
																	} else {
																		const err85 = {
																			instancePath: instancePath + "/declarations",
																			schemaPath: "#/oneOf/7/properties/declarations/type",
																			keyword: "type",
																			params: { type: "array" },
																			message: "must be array",
																		};
																		if (vErrors === null) {
																			vErrors = [err85];
																		} else {
																			vErrors.push(err85);
																		}
																		errors++;
																	}
																}
																var valid27 = _errs111 === errors;
															} else {
																var valid27 = true;
															}
															if (valid27) {
																if (data.references !== undefined) {
																	let data41 = data.references;
																	const _errs114 = errors;
																	if (errors === _errs114) {
																		if (Array.isArray(data41)) {
																			var valid32 = true;
																			const len1 = data41.length;
																			for (let i1 = 0; i1 < len1; i1++) {
																				const _errs116 = errors;
																				if (
																					!validate26(data41[i1], {
																						instancePath: instancePath + "/references/" + i1,
																						parentData: data41,
																						parentDataProperty: i1,
																						rootData,
																						dynamicAnchors,
																					})
																				) {
																					vErrors =
																						vErrors === null
																							? validate26.errors
																							: vErrors.concat(validate26.errors);
																					errors = vErrors.length;
																				}
																				var valid32 = _errs116 === errors;
																				if (!valid32) {
																					break;
																				}
																			}
																		} else {
																			const err86 = {
																				instancePath: instancePath + "/references",
																				schemaPath: "#/oneOf/7/properties/references/type",
																				keyword: "type",
																				params: { type: "array" },
																				message: "must be array",
																			};
																			if (vErrors === null) {
																				vErrors = [err86];
																			} else {
																				vErrors.push(err86);
																			}
																			errors++;
																		}
																	}
																	var valid27 = _errs114 === errors;
																} else {
																	var valid27 = true;
																}
																if (valid27) {
																	if (data.edges !== undefined) {
																		let data43 = data.edges;
																		const _errs117 = errors;
																		if (errors === _errs117) {
																			if (Array.isArray(data43)) {
																				var valid33 = true;
																				const len2 = data43.length;
																				for (let i2 = 0; i2 < len2; i2++) {
																					const _errs119 = errors;
																					if (
																						!validate28(data43[i2], {
																							instancePath: instancePath + "/edges/" + i2,
																							parentData: data43,
																							parentDataProperty: i2,
																							rootData,
																							dynamicAnchors,
																						})
																					) {
																						vErrors =
																							vErrors === null
																								? validate28.errors
																								: vErrors.concat(validate28.errors);
																						errors = vErrors.length;
																					}
																					var valid33 = _errs119 === errors;
																					if (!valid33) {
																						break;
																					}
																				}
																			} else {
																				const err87 = {
																					instancePath: instancePath + "/edges",
																					schemaPath: "#/oneOf/7/properties/edges/type",
																					keyword: "type",
																					params: { type: "array" },
																					message: "must be array",
																				};
																				if (vErrors === null) {
																					vErrors = [err87];
																				} else {
																					vErrors.push(err87);
																				}
																				errors++;
																			}
																		}
																		var valid27 = _errs117 === errors;
																	} else {
																		var valid27 = true;
																	}
																	if (valid27) {
																		if (data.linksComplete !== undefined) {
																			const _errs120 = errors;
																			if (typeof data.linksComplete !== "boolean") {
																				const err88 = {
																					instancePath: instancePath + "/linksComplete",
																					schemaPath: "#/oneOf/7/properties/linksComplete/type",
																					keyword: "type",
																					params: { type: "boolean" },
																					message: "must be boolean",
																				};
																				if (vErrors === null) {
																					vErrors = [err88];
																				} else {
																					vErrors.push(err88);
																				}
																				errors++;
																			}
																			var valid27 = _errs120 === errors;
																		} else {
																			var valid27 = true;
																		}
																	}
																}
															}
														}
													}
												}
											}
										}
									}
								} else {
									const err89 = {
										instancePath,
										schemaPath: "#/oneOf/7/type",
										keyword: "type",
										params: { type: "object" },
										message: "must be object",
									};
									if (vErrors === null) {
										vErrors = [err89];
									} else {
										vErrors.push(err89);
									}
									errors++;
								}
							}
							var _valid0 = _errs98 === errors;
							if (_valid0 && valid0) {
								valid0 = false;
								passing0 = [passing0, 7];
							} else {
								if (_valid0) {
									valid0 = true;
									passing0 = 7;
									if (props0 !== true) {
										props0 = props0 || Object.create(emptyObj0);
										props0.type = true;
										props0.requestId = true;
										props0.fileId = true;
										props0.side = true;
										props0.producer = true;
										props0.declarations = true;
										props0.references = true;
										props0.edges = true;
										props0.linksComplete = true;
									}
								}
								const _errs122 = errors;
								if (errors === _errs122) {
									if (data && typeof data == "object" && !Array.isArray(data)) {
										let missing8;
										if (
											(data.type === undefined && (missing8 = "type")) ||
											(data.requestId === undefined && (missing8 = "requestId")) ||
											(data.severity === undefined && (missing8 = "severity")) ||
											(data.message === undefined && (missing8 = "message"))
										) {
											const err90 = {
												instancePath,
												schemaPath: "#/oneOf/8/required",
												keyword: "required",
												params: { missingProperty: missing8 },
												message: "must have required property '" + missing8 + "'",
											};
											if (vErrors === null) {
												vErrors = [err90];
											} else {
												vErrors.push(err90);
											}
											errors++;
										} else {
											if (data.type !== undefined) {
												const _errs124 = errors;
												if ("diagnostic" !== data.type) {
													const err91 = {
														instancePath: instancePath + "/type",
														schemaPath: "#/oneOf/8/properties/type/const",
														keyword: "const",
														params: { allowedValue: "diagnostic" },
														message: "must be equal to constant",
													};
													if (vErrors === null) {
														vErrors = [err91];
													} else {
														vErrors.push(err91);
													}
													errors++;
												}
												var valid34 = _errs124 === errors;
											} else {
												var valid34 = true;
											}
											if (valid34) {
												if (data.requestId !== undefined) {
													let data47 = data.requestId;
													const _errs125 = errors;
													const _errs126 = errors;
													if (errors === _errs126) {
														if (typeof data47 === "string") {
															if (func1(data47) < 1) {
																const err92 = {
																	instancePath: instancePath + "/requestId",
																	schemaPath: "common.schema.json#/$defs/Id/minLength",
																	keyword: "minLength",
																	params: { limit: 1 },
																	message: "must NOT have fewer than 1 characters",
																};
																if (vErrors === null) {
																	vErrors = [err92];
																} else {
																	vErrors.push(err92);
																}
																errors++;
															}
														} else {
															const err93 = {
																instancePath: instancePath + "/requestId",
																schemaPath: "common.schema.json#/$defs/Id/type",
																keyword: "type",
																params: { type: "string" },
																message: "must be string",
															};
															if (vErrors === null) {
																vErrors = [err93];
															} else {
																vErrors.push(err93);
															}
															errors++;
														}
													}
													var valid34 = _errs125 === errors;
												} else {
													var valid34 = true;
												}
												if (valid34) {
													if (data.severity !== undefined) {
														let data48 = data.severity;
														const _errs128 = errors;
														if (typeof data48 !== "string") {
															const err94 = {
																instancePath: instancePath + "/severity",
																schemaPath: "#/oneOf/8/properties/severity/type",
																keyword: "type",
																params: { type: "string" },
																message: "must be string",
															};
															if (vErrors === null) {
																vErrors = [err94];
															} else {
																vErrors.push(err94);
															}
															errors++;
														}
														if (!(
															data48 === "error" ||
															data48 === "warning" ||
															data48 === "info"
														)) {
															const err95 = {
																instancePath: instancePath + "/severity",
																schemaPath: "#/oneOf/8/properties/severity/enum",
																keyword: "enum",
																params: {
																	allowedValues: schema31.oneOf[8].properties.severity.enum,
																},
																message: "must be equal to one of the allowed values",
															};
															if (vErrors === null) {
																vErrors = [err95];
															} else {
																vErrors.push(err95);
															}
															errors++;
														}
														var valid34 = _errs128 === errors;
													} else {
														var valid34 = true;
													}
													if (valid34) {
														if (data.message !== undefined) {
															let data49 = data.message;
															const _errs130 = errors;
															const _errs131 = errors;
															if (errors === _errs131) {
																if (typeof data49 === "string") {
																	if (func1(data49) < 1) {
																		const err96 = {
																			instancePath: instancePath + "/message",
																			schemaPath: "common.schema.json#/$defs/Text/minLength",
																			keyword: "minLength",
																			params: { limit: 1 },
																			message: "must NOT have fewer than 1 characters",
																		};
																		if (vErrors === null) {
																			vErrors = [err96];
																		} else {
																			vErrors.push(err96);
																		}
																		errors++;
																	}
																} else {
																	const err97 = {
																		instancePath: instancePath + "/message",
																		schemaPath: "common.schema.json#/$defs/Text/type",
																		keyword: "type",
																		params: { type: "string" },
																		message: "must be string",
																	};
																	if (vErrors === null) {
																		vErrors = [err97];
																	} else {
																		vErrors.push(err97);
																	}
																	errors++;
																}
															}
															var valid34 = _errs130 === errors;
														} else {
															var valid34 = true;
														}
														if (valid34) {
															if (data.file !== undefined) {
																const _errs133 = errors;
																if (
																	!validate38(data.file, {
																		instancePath: instancePath + "/file",
																		parentData: data,
																		parentDataProperty: "file",
																		rootData,
																		dynamicAnchors,
																	})
																) {
																	vErrors =
																		vErrors === null
																			? validate38.errors
																			: vErrors.concat(validate38.errors);
																	errors = vErrors.length;
																}
																var valid34 = _errs133 === errors;
															} else {
																var valid34 = true;
															}
															if (valid34) {
																if (data.span !== undefined) {
																	let data51 = data.span;
																	const _errs134 = errors;
																	const _errs135 = errors;
																	if (errors === _errs135) {
																		if (
																			data51 &&
																			typeof data51 == "object" &&
																			!Array.isArray(data51)
																		) {
																			let missing9;
																			if (
																				(data51.start === undefined && (missing9 = "start")) ||
																				(data51.end === undefined && (missing9 = "end"))
																			) {
																				const err98 = {
																					instancePath: instancePath + "/span",
																					schemaPath: "#/$defs/ByteSpan/required",
																					keyword: "required",
																					params: { missingProperty: missing9 },
																					message: "must have required property '" + missing9 + "'",
																				};
																				if (vErrors === null) {
																					vErrors = [err98];
																				} else {
																					vErrors.push(err98);
																				}
																				errors++;
																			} else {
																				if (data51.start !== undefined) {
																					let data52 = data51.start;
																					const _errs137 = errors;
																					if (!(
																						typeof data52 == "number" &&
																						!(data52 % 1) &&
																						!isNaN(data52) &&
																						isFinite(data52)
																					)) {
																						const err99 = {
																							instancePath: instancePath + "/span/start",
																							schemaPath: "#/$defs/ByteSpan/properties/start/type",
																							keyword: "type",
																							params: { type: "integer" },
																							message: "must be integer",
																						};
																						if (vErrors === null) {
																							vErrors = [err99];
																						} else {
																							vErrors.push(err99);
																						}
																						errors++;
																					}
																					if (errors === _errs137) {
																						if (typeof data52 == "number" && isFinite(data52)) {
																							if (data52 > 4294967295 || isNaN(data52)) {
																								const err100 = {
																									instancePath: instancePath + "/span/start",
																									schemaPath:
																										"#/$defs/ByteSpan/properties/start/maximum",
																									keyword: "maximum",
																									params: { comparison: "<=", limit: 4294967295 },
																									message: "must be <= 4294967295",
																								};
																								if (vErrors === null) {
																									vErrors = [err100];
																								} else {
																									vErrors.push(err100);
																								}
																								errors++;
																							} else {
																								if (data52 < 0 || isNaN(data52)) {
																									const err101 = {
																										instancePath: instancePath + "/span/start",
																										schemaPath:
																											"#/$defs/ByteSpan/properties/start/minimum",
																										keyword: "minimum",
																										params: { comparison: ">=", limit: 0 },
																										message: "must be >= 0",
																									};
																									if (vErrors === null) {
																										vErrors = [err101];
																									} else {
																										vErrors.push(err101);
																									}
																									errors++;
																								}
																							}
																						}
																					}
																					var valid38 = _errs137 === errors;
																				} else {
																					var valid38 = true;
																				}
																				if (valid38) {
																					if (data51.end !== undefined) {
																						let data53 = data51.end;
																						const _errs139 = errors;
																						if (!(
																							typeof data53 == "number" &&
																							!(data53 % 1) &&
																							!isNaN(data53) &&
																							isFinite(data53)
																						)) {
																							const err102 = {
																								instancePath: instancePath + "/span/end",
																								schemaPath: "#/$defs/ByteSpan/properties/end/type",
																								keyword: "type",
																								params: { type: "integer" },
																								message: "must be integer",
																							};
																							if (vErrors === null) {
																								vErrors = [err102];
																							} else {
																								vErrors.push(err102);
																							}
																							errors++;
																						}
																						if (errors === _errs139) {
																							if (typeof data53 == "number" && isFinite(data53)) {
																								if (data53 > 4294967295 || isNaN(data53)) {
																									const err103 = {
																										instancePath: instancePath + "/span/end",
																										schemaPath:
																											"#/$defs/ByteSpan/properties/end/maximum",
																										keyword: "maximum",
																										params: { comparison: "<=", limit: 4294967295 },
																										message: "must be <= 4294967295",
																									};
																									if (vErrors === null) {
																										vErrors = [err103];
																									} else {
																										vErrors.push(err103);
																									}
																									errors++;
																								} else {
																									if (data53 < 0 || isNaN(data53)) {
																										const err104 = {
																											instancePath: instancePath + "/span/end",
																											schemaPath:
																												"#/$defs/ByteSpan/properties/end/minimum",
																											keyword: "minimum",
																											params: { comparison: ">=", limit: 0 },
																											message: "must be >= 0",
																										};
																										if (vErrors === null) {
																											vErrors = [err104];
																										} else {
																											vErrors.push(err104);
																										}
																										errors++;
																									}
																								}
																							}
																						}
																						var valid38 = _errs139 === errors;
																					} else {
																						var valid38 = true;
																					}
																				}
																			}
																		} else {
																			const err105 = {
																				instancePath: instancePath + "/span",
																				schemaPath: "#/$defs/ByteSpan/type",
																				keyword: "type",
																				params: { type: "object" },
																				message: "must be object",
																			};
																			if (vErrors === null) {
																				vErrors = [err105];
																			} else {
																				vErrors.push(err105);
																			}
																			errors++;
																		}
																	}
																	var valid34 = _errs134 === errors;
																} else {
																	var valid34 = true;
																}
																if (valid34) {
																	if (data.producer !== undefined) {
																		const _errs141 = errors;
																		if (
																			!validate22(data.producer, {
																				instancePath: instancePath + "/producer",
																				parentData: data,
																				parentDataProperty: "producer",
																				rootData,
																				dynamicAnchors,
																			})
																		) {
																			vErrors =
																				vErrors === null
																					? validate22.errors
																					: vErrors.concat(validate22.errors);
																			errors = vErrors.length;
																		}
																		var valid34 = _errs141 === errors;
																	} else {
																		var valid34 = true;
																	}
																}
															}
														}
													}
												}
											}
										}
									} else {
										const err106 = {
											instancePath,
											schemaPath: "#/oneOf/8/type",
											keyword: "type",
											params: { type: "object" },
											message: "must be object",
										};
										if (vErrors === null) {
											vErrors = [err106];
										} else {
											vErrors.push(err106);
										}
										errors++;
									}
								}
								var _valid0 = _errs122 === errors;
								if (_valid0 && valid0) {
									valid0 = false;
									passing0 = [passing0, 8];
								} else {
									if (_valid0) {
										valid0 = true;
										passing0 = 8;
										if (props0 !== true) {
											props0 = props0 || Object.create(emptyObj0);
											props0.type = true;
											props0.requestId = true;
											props0.severity = true;
											props0.message = true;
											props0.file = true;
											props0.span = true;
											props0.producer = true;
										}
									}
									const _errs142 = errors;
									if (errors === _errs142) {
										if (data && typeof data == "object" && !Array.isArray(data)) {
											let missing10;
											if (
												(data.type === undefined && (missing10 = "type")) ||
												(data.requestId === undefined && (missing10 = "requestId")) ||
												(data.side === undefined && (missing10 = "side")) ||
												(data.coverage === undefined && (missing10 = "coverage"))
											) {
												const err107 = {
													instancePath,
													schemaPath: "#/oneOf/9/required",
													keyword: "required",
													params: { missingProperty: missing10 },
													message: "must have required property '" + missing10 + "'",
												};
												if (vErrors === null) {
													vErrors = [err107];
												} else {
													vErrors.push(err107);
												}
												errors++;
											} else {
												if (data.type !== undefined) {
													const _errs144 = errors;
													if ("coverage" !== data.type) {
														const err108 = {
															instancePath: instancePath + "/type",
															schemaPath: "#/oneOf/9/properties/type/const",
															keyword: "const",
															params: { allowedValue: "coverage" },
															message: "must be equal to constant",
														};
														if (vErrors === null) {
															vErrors = [err108];
														} else {
															vErrors.push(err108);
														}
														errors++;
													}
													var valid39 = _errs144 === errors;
												} else {
													var valid39 = true;
												}
												if (valid39) {
													if (data.requestId !== undefined) {
														let data56 = data.requestId;
														const _errs145 = errors;
														const _errs146 = errors;
														if (errors === _errs146) {
															if (typeof data56 === "string") {
																if (func1(data56) < 1) {
																	const err109 = {
																		instancePath: instancePath + "/requestId",
																		schemaPath: "common.schema.json#/$defs/Id/minLength",
																		keyword: "minLength",
																		params: { limit: 1 },
																		message: "must NOT have fewer than 1 characters",
																	};
																	if (vErrors === null) {
																		vErrors = [err109];
																	} else {
																		vErrors.push(err109);
																	}
																	errors++;
																}
															} else {
																const err110 = {
																	instancePath: instancePath + "/requestId",
																	schemaPath: "common.schema.json#/$defs/Id/type",
																	keyword: "type",
																	params: { type: "string" },
																	message: "must be string",
																};
																if (vErrors === null) {
																	vErrors = [err110];
																} else {
																	vErrors.push(err110);
																}
																errors++;
															}
														}
														var valid39 = _errs145 === errors;
													} else {
														var valid39 = true;
													}
													if (valid39) {
														if (data.side !== undefined) {
															let data57 = data.side;
															const _errs148 = errors;
															if (typeof data57 !== "string") {
																const err111 = {
																	instancePath: instancePath + "/side",
																	schemaPath: "common.schema.json#/$defs/Side/type",
																	keyword: "type",
																	params: { type: "string" },
																	message: "must be string",
																};
																if (vErrors === null) {
																	vErrors = [err111];
																} else {
																	vErrors.push(err111);
																}
																errors++;
															}
															if (!(data57 === "old" || data57 === "new")) {
																const err112 = {
																	instancePath: instancePath + "/side",
																	schemaPath: "common.schema.json#/$defs/Side/enum",
																	keyword: "enum",
																	params: { allowedValues: schema43.enum },
																	message: "must be equal to one of the allowed values",
																};
																if (vErrors === null) {
																	vErrors = [err112];
																} else {
																	vErrors.push(err112);
																}
																errors++;
															}
															var valid39 = _errs148 === errors;
														} else {
															var valid39 = true;
														}
														if (valid39) {
															if (data.coverage !== undefined) {
																const _errs151 = errors;
																if (
																	!validate41(data.coverage, {
																		instancePath: instancePath + "/coverage",
																		parentData: data,
																		parentDataProperty: "coverage",
																		rootData,
																		dynamicAnchors,
																	})
																) {
																	vErrors =
																		vErrors === null
																			? validate41.errors
																			: vErrors.concat(validate41.errors);
																	errors = vErrors.length;
																}
																var valid39 = _errs151 === errors;
															} else {
																var valid39 = true;
															}
														}
													}
												}
											}
										} else {
											const err113 = {
												instancePath,
												schemaPath: "#/oneOf/9/type",
												keyword: "type",
												params: { type: "object" },
												message: "must be object",
											};
											if (vErrors === null) {
												vErrors = [err113];
											} else {
												vErrors.push(err113);
											}
											errors++;
										}
									}
									var _valid0 = _errs142 === errors;
									if (_valid0 && valid0) {
										valid0 = false;
										passing0 = [passing0, 9];
									} else {
										if (_valid0) {
											valid0 = true;
											passing0 = 9;
											if (props0 !== true) {
												props0 = props0 || Object.create(emptyObj0);
												props0.type = true;
												props0.requestId = true;
												props0.side = true;
												props0.coverage = true;
											}
										}
										const _errs152 = errors;
										if (errors === _errs152) {
											if (data && typeof data == "object" && !Array.isArray(data)) {
												let missing11;
												if (
													(data.type === undefined && (missing11 = "type")) ||
													(data.requestId === undefined && (missing11 = "requestId")) ||
													(data.analyzers === undefined && (missing11 = "analyzers"))
												) {
													const err114 = {
														instancePath,
														schemaPath: "#/oneOf/10/required",
														keyword: "required",
														params: { missingProperty: missing11 },
														message: "must have required property '" + missing11 + "'",
													};
													if (vErrors === null) {
														vErrors = [err114];
													} else {
														vErrors.push(err114);
													}
													errors++;
												} else {
													if (data.type !== undefined) {
														const _errs154 = errors;
														if ("complete" !== data.type) {
															const err115 = {
																instancePath: instancePath + "/type",
																schemaPath: "#/oneOf/10/properties/type/const",
																keyword: "const",
																params: { allowedValue: "complete" },
																message: "must be equal to constant",
															};
															if (vErrors === null) {
																vErrors = [err115];
															} else {
																vErrors.push(err115);
															}
															errors++;
														}
														var valid42 = _errs154 === errors;
													} else {
														var valid42 = true;
													}
													if (valid42) {
														if (data.requestId !== undefined) {
															let data60 = data.requestId;
															const _errs155 = errors;
															const _errs156 = errors;
															if (errors === _errs156) {
																if (typeof data60 === "string") {
																	if (func1(data60) < 1) {
																		const err116 = {
																			instancePath: instancePath + "/requestId",
																			schemaPath: "common.schema.json#/$defs/Id/minLength",
																			keyword: "minLength",
																			params: { limit: 1 },
																			message: "must NOT have fewer than 1 characters",
																		};
																		if (vErrors === null) {
																			vErrors = [err116];
																		} else {
																			vErrors.push(err116);
																		}
																		errors++;
																	}
																} else {
																	const err117 = {
																		instancePath: instancePath + "/requestId",
																		schemaPath: "common.schema.json#/$defs/Id/type",
																		keyword: "type",
																		params: { type: "string" },
																		message: "must be string",
																	};
																	if (vErrors === null) {
																		vErrors = [err117];
																	} else {
																		vErrors.push(err117);
																	}
																	errors++;
																}
															}
															var valid42 = _errs155 === errors;
														} else {
															var valid42 = true;
														}
														if (valid42) {
															if (data.analyzers !== undefined) {
																let data61 = data.analyzers;
																const _errs158 = errors;
																if (errors === _errs158) {
																	if (Array.isArray(data61)) {
																		var valid44 = true;
																		const len3 = data61.length;
																		for (let i3 = 0; i3 < len3; i3++) {
																			const _errs160 = errors;
																			if (
																				!validate22(data61[i3], {
																					instancePath: instancePath + "/analyzers/" + i3,
																					parentData: data61,
																					parentDataProperty: i3,
																					rootData,
																					dynamicAnchors,
																				})
																			) {
																				vErrors =
																					vErrors === null
																						? validate22.errors
																						: vErrors.concat(validate22.errors);
																				errors = vErrors.length;
																			}
																			var valid44 = _errs160 === errors;
																			if (!valid44) {
																				break;
																			}
																		}
																	} else {
																		const err118 = {
																			instancePath: instancePath + "/analyzers",
																			schemaPath: "#/oneOf/10/properties/analyzers/type",
																			keyword: "type",
																			params: { type: "array" },
																			message: "must be array",
																		};
																		if (vErrors === null) {
																			vErrors = [err118];
																		} else {
																			vErrors.push(err118);
																		}
																		errors++;
																	}
																}
																var valid42 = _errs158 === errors;
															} else {
																var valid42 = true;
															}
														}
													}
												}
											} else {
												const err119 = {
													instancePath,
													schemaPath: "#/oneOf/10/type",
													keyword: "type",
													params: { type: "object" },
													message: "must be object",
												};
												if (vErrors === null) {
													vErrors = [err119];
												} else {
													vErrors.push(err119);
												}
												errors++;
											}
										}
										var _valid0 = _errs152 === errors;
										if (_valid0 && valid0) {
											valid0 = false;
											passing0 = [passing0, 10];
										} else {
											if (_valid0) {
												valid0 = true;
												passing0 = 10;
												if (props0 !== true) {
													props0 = props0 || Object.create(emptyObj0);
													props0.type = true;
													props0.requestId = true;
													props0.analyzers = true;
												}
											}
											const _errs161 = errors;
											if (errors === _errs161) {
												if (data && typeof data == "object" && !Array.isArray(data)) {
													let missing12;
													if (
														(data.type === undefined && (missing12 = "type")) ||
														(data.requestId === undefined && (missing12 = "requestId")) ||
														(data.message === undefined && (missing12 = "message"))
													) {
														const err120 = {
															instancePath,
															schemaPath: "#/oneOf/11/required",
															keyword: "required",
															params: { missingProperty: missing12 },
															message: "must have required property '" + missing12 + "'",
														};
														if (vErrors === null) {
															vErrors = [err120];
														} else {
															vErrors.push(err120);
														}
														errors++;
													} else {
														if (data.type !== undefined) {
															const _errs163 = errors;
															if ("failed" !== data.type) {
																const err121 = {
																	instancePath: instancePath + "/type",
																	schemaPath: "#/oneOf/11/properties/type/const",
																	keyword: "const",
																	params: { allowedValue: "failed" },
																	message: "must be equal to constant",
																};
																if (vErrors === null) {
																	vErrors = [err121];
																} else {
																	vErrors.push(err121);
																}
																errors++;
															}
															var valid45 = _errs163 === errors;
														} else {
															var valid45 = true;
														}
														if (valid45) {
															if (data.requestId !== undefined) {
																let data64 = data.requestId;
																const _errs164 = errors;
																const _errs165 = errors;
																if (errors === _errs165) {
																	if (typeof data64 === "string") {
																		if (func1(data64) < 1) {
																			const err122 = {
																				instancePath: instancePath + "/requestId",
																				schemaPath: "common.schema.json#/$defs/Id/minLength",
																				keyword: "minLength",
																				params: { limit: 1 },
																				message: "must NOT have fewer than 1 characters",
																			};
																			if (vErrors === null) {
																				vErrors = [err122];
																			} else {
																				vErrors.push(err122);
																			}
																			errors++;
																		}
																	} else {
																		const err123 = {
																			instancePath: instancePath + "/requestId",
																			schemaPath: "common.schema.json#/$defs/Id/type",
																			keyword: "type",
																			params: { type: "string" },
																			message: "must be string",
																		};
																		if (vErrors === null) {
																			vErrors = [err123];
																		} else {
																			vErrors.push(err123);
																		}
																		errors++;
																	}
																}
																var valid45 = _errs164 === errors;
															} else {
																var valid45 = true;
															}
															if (valid45) {
																if (data.message !== undefined) {
																	let data65 = data.message;
																	const _errs167 = errors;
																	const _errs168 = errors;
																	if (errors === _errs168) {
																		if (typeof data65 === "string") {
																			if (func1(data65) < 1) {
																				const err124 = {
																					instancePath: instancePath + "/message",
																					schemaPath: "common.schema.json#/$defs/Text/minLength",
																					keyword: "minLength",
																					params: { limit: 1 },
																					message: "must NOT have fewer than 1 characters",
																				};
																				if (vErrors === null) {
																					vErrors = [err124];
																				} else {
																					vErrors.push(err124);
																				}
																				errors++;
																			}
																		} else {
																			const err125 = {
																				instancePath: instancePath + "/message",
																				schemaPath: "common.schema.json#/$defs/Text/type",
																				keyword: "type",
																				params: { type: "string" },
																				message: "must be string",
																			};
																			if (vErrors === null) {
																				vErrors = [err125];
																			} else {
																				vErrors.push(err125);
																			}
																			errors++;
																		}
																	}
																	var valid45 = _errs167 === errors;
																} else {
																	var valid45 = true;
																}
															}
														}
													}
												} else {
													const err126 = {
														instancePath,
														schemaPath: "#/oneOf/11/type",
														keyword: "type",
														params: { type: "object" },
														message: "must be object",
													};
													if (vErrors === null) {
														vErrors = [err126];
													} else {
														vErrors.push(err126);
													}
													errors++;
												}
											}
											var _valid0 = _errs161 === errors;
											if (_valid0 && valid0) {
												valid0 = false;
												passing0 = [passing0, 11];
											} else {
												if (_valid0) {
													valid0 = true;
													passing0 = 11;
													if (props0 !== true) {
														props0 = props0 || Object.create(emptyObj0);
														props0.type = true;
														props0.requestId = true;
														props0.message = true;
													}
												}
											}
										}
									}
								}
							}
						}
					}
				}
			}
		}
	}
	if (!valid0) {
		const err127 = {
			instancePath,
			schemaPath: "#/oneOf",
			keyword: "oneOf",
			params: { passingSchemas: passing0 },
			message: "must match exactly one schema in oneOf",
		};
		if (vErrors === null) {
			vErrors = [err127];
		} else {
			vErrors.push(err127);
		}
		errors++;
		validate20.errors = vErrors;
		return false;
	} else {
		errors = _errs0;
		if (vErrors !== null) {
			if (_errs0) {
				vErrors.length = _errs0;
			} else {
				vErrors = null;
			}
		}
	}
	validate20.errors = vErrors;
	evaluated0.props = props0;
	return errors === 0;
}
validate20.evaluated = { dynamicProps: true, dynamicItems: false };
export const anchor = validate32;
export const apiError = validate50;
const schema100 = {
	$schema: "https://json-schema.org/draft/2020-12/schema",
	$id: "api-error.schema.json",
	title: "ApiError",
	description:
		"The body of every API error. An unknown and a forbidden resource both get not_found. refused is for a request that isn't allowed wherever it points, rate_limited for one that came too soon after others, and internal_error for an unexpected failure.",
	oneOf: [
		{
			title: "PlainApiError",
			type: "object",
			required: ["code", "message"],
			properties: {
				code: {
					type: "string",
					enum: [
						"invalid_request",
						"unauthenticated",
						"not_found",
						"conflict",
						"cursor_expired",
						"refused",
						"rate_limited",
						"internal_error",
					],
				},
				message: { $ref: "common.schema.json#/$defs/Text" },
			},
		},
		{
			title: "UnavailableApiError",
			type: "object",
			required: ["code", "message", "reason"],
			properties: {
				code: { const: "unavailable" },
				message: { $ref: "common.schema.json#/$defs/Text" },
				reason: { type: "string", enum: ["restricted", "binary", "missing"] },
			},
		},
		{
			title: "IncompatibleSchemaVersionApiError",
			type: "object",
			required: ["code", "message", "found", "supported"],
			properties: {
				code: { const: "incompatible_schema_version" },
				message: { $ref: "common.schema.json#/$defs/Text" },
				found: { type: "string" },
				supported: { type: "string" },
			},
		},
	],
};
function validate50(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	/*# sourceURL="api-error.schema.json" */ let vErrors = null;
	let errors = 0;
	const evaluated0 = validate50.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	const _errs0 = errors;
	let valid0 = false;
	let passing0 = null;
	const _errs1 = errors;
	if (errors === _errs1) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.code === undefined && (missing0 = "code")) ||
				(data.message === undefined && (missing0 = "message"))
			) {
				const err0 = {
					instancePath,
					schemaPath: "#/oneOf/0/required",
					keyword: "required",
					params: { missingProperty: missing0 },
					message: "must have required property '" + missing0 + "'",
				};
				if (vErrors === null) {
					vErrors = [err0];
				} else {
					vErrors.push(err0);
				}
				errors++;
			} else {
				if (data.code !== undefined) {
					let data0 = data.code;
					const _errs3 = errors;
					if (typeof data0 !== "string") {
						const err1 = {
							instancePath: instancePath + "/code",
							schemaPath: "#/oneOf/0/properties/code/type",
							keyword: "type",
							params: { type: "string" },
							message: "must be string",
						};
						if (vErrors === null) {
							vErrors = [err1];
						} else {
							vErrors.push(err1);
						}
						errors++;
					}
					if (!(
						data0 === "invalid_request" ||
						data0 === "unauthenticated" ||
						data0 === "not_found" ||
						data0 === "conflict" ||
						data0 === "cursor_expired" ||
						data0 === "refused" ||
						data0 === "rate_limited" ||
						data0 === "internal_error"
					)) {
						const err2 = {
							instancePath: instancePath + "/code",
							schemaPath: "#/oneOf/0/properties/code/enum",
							keyword: "enum",
							params: { allowedValues: schema100.oneOf[0].properties.code.enum },
							message: "must be equal to one of the allowed values",
						};
						if (vErrors === null) {
							vErrors = [err2];
						} else {
							vErrors.push(err2);
						}
						errors++;
					}
					var valid1 = _errs3 === errors;
				} else {
					var valid1 = true;
				}
				if (valid1) {
					if (data.message !== undefined) {
						let data1 = data.message;
						const _errs5 = errors;
						const _errs6 = errors;
						if (errors === _errs6) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									const err3 = {
										instancePath: instancePath + "/message",
										schemaPath: "common.schema.json#/$defs/Text/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									};
									if (vErrors === null) {
										vErrors = [err3];
									} else {
										vErrors.push(err3);
									}
									errors++;
								}
							} else {
								const err4 = {
									instancePath: instancePath + "/message",
									schemaPath: "common.schema.json#/$defs/Text/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								};
								if (vErrors === null) {
									vErrors = [err4];
								} else {
									vErrors.push(err4);
								}
								errors++;
							}
						}
						var valid1 = _errs5 === errors;
					} else {
						var valid1 = true;
					}
				}
			}
		} else {
			const err5 = {
				instancePath,
				schemaPath: "#/oneOf/0/type",
				keyword: "type",
				params: { type: "object" },
				message: "must be object",
			};
			if (vErrors === null) {
				vErrors = [err5];
			} else {
				vErrors.push(err5);
			}
			errors++;
		}
	}
	var _valid0 = _errs1 === errors;
	if (_valid0) {
		valid0 = true;
		passing0 = 0;
		var props0 = Object.create(emptyObj0);
		props0.code = true;
		props0.message = true;
	}
	const _errs8 = errors;
	if (errors === _errs8) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing1;
			if (
				(data.code === undefined && (missing1 = "code")) ||
				(data.message === undefined && (missing1 = "message")) ||
				(data.reason === undefined && (missing1 = "reason"))
			) {
				const err6 = {
					instancePath,
					schemaPath: "#/oneOf/1/required",
					keyword: "required",
					params: { missingProperty: missing1 },
					message: "must have required property '" + missing1 + "'",
				};
				if (vErrors === null) {
					vErrors = [err6];
				} else {
					vErrors.push(err6);
				}
				errors++;
			} else {
				if (data.code !== undefined) {
					const _errs10 = errors;
					if ("unavailable" !== data.code) {
						const err7 = {
							instancePath: instancePath + "/code",
							schemaPath: "#/oneOf/1/properties/code/const",
							keyword: "const",
							params: { allowedValue: "unavailable" },
							message: "must be equal to constant",
						};
						if (vErrors === null) {
							vErrors = [err7];
						} else {
							vErrors.push(err7);
						}
						errors++;
					}
					var valid3 = _errs10 === errors;
				} else {
					var valid3 = true;
				}
				if (valid3) {
					if (data.message !== undefined) {
						let data3 = data.message;
						const _errs11 = errors;
						const _errs12 = errors;
						if (errors === _errs12) {
							if (typeof data3 === "string") {
								if (func1(data3) < 1) {
									const err8 = {
										instancePath: instancePath + "/message",
										schemaPath: "common.schema.json#/$defs/Text/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									};
									if (vErrors === null) {
										vErrors = [err8];
									} else {
										vErrors.push(err8);
									}
									errors++;
								}
							} else {
								const err9 = {
									instancePath: instancePath + "/message",
									schemaPath: "common.schema.json#/$defs/Text/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								};
								if (vErrors === null) {
									vErrors = [err9];
								} else {
									vErrors.push(err9);
								}
								errors++;
							}
						}
						var valid3 = _errs11 === errors;
					} else {
						var valid3 = true;
					}
					if (valid3) {
						if (data.reason !== undefined) {
							let data4 = data.reason;
							const _errs14 = errors;
							if (typeof data4 !== "string") {
								const err10 = {
									instancePath: instancePath + "/reason",
									schemaPath: "#/oneOf/1/properties/reason/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								};
								if (vErrors === null) {
									vErrors = [err10];
								} else {
									vErrors.push(err10);
								}
								errors++;
							}
							if (!(data4 === "restricted" || data4 === "binary" || data4 === "missing")) {
								const err11 = {
									instancePath: instancePath + "/reason",
									schemaPath: "#/oneOf/1/properties/reason/enum",
									keyword: "enum",
									params: { allowedValues: schema100.oneOf[1].properties.reason.enum },
									message: "must be equal to one of the allowed values",
								};
								if (vErrors === null) {
									vErrors = [err11];
								} else {
									vErrors.push(err11);
								}
								errors++;
							}
							var valid3 = _errs14 === errors;
						} else {
							var valid3 = true;
						}
					}
				}
			}
		} else {
			const err12 = {
				instancePath,
				schemaPath: "#/oneOf/1/type",
				keyword: "type",
				params: { type: "object" },
				message: "must be object",
			};
			if (vErrors === null) {
				vErrors = [err12];
			} else {
				vErrors.push(err12);
			}
			errors++;
		}
	}
	var _valid0 = _errs8 === errors;
	if (_valid0 && valid0) {
		valid0 = false;
		passing0 = [passing0, 1];
	} else {
		if (_valid0) {
			valid0 = true;
			passing0 = 1;
			if (props0 !== true) {
				props0 = props0 || Object.create(emptyObj0);
				props0.code = true;
				props0.message = true;
				props0.reason = true;
			}
		}
		const _errs16 = errors;
		if (errors === _errs16) {
			if (data && typeof data == "object" && !Array.isArray(data)) {
				let missing2;
				if (
					(data.code === undefined && (missing2 = "code")) ||
					(data.message === undefined && (missing2 = "message")) ||
					(data.found === undefined && (missing2 = "found")) ||
					(data.supported === undefined && (missing2 = "supported"))
				) {
					const err13 = {
						instancePath,
						schemaPath: "#/oneOf/2/required",
						keyword: "required",
						params: { missingProperty: missing2 },
						message: "must have required property '" + missing2 + "'",
					};
					if (vErrors === null) {
						vErrors = [err13];
					} else {
						vErrors.push(err13);
					}
					errors++;
				} else {
					if (data.code !== undefined) {
						const _errs18 = errors;
						if ("incompatible_schema_version" !== data.code) {
							const err14 = {
								instancePath: instancePath + "/code",
								schemaPath: "#/oneOf/2/properties/code/const",
								keyword: "const",
								params: { allowedValue: "incompatible_schema_version" },
								message: "must be equal to constant",
							};
							if (vErrors === null) {
								vErrors = [err14];
							} else {
								vErrors.push(err14);
							}
							errors++;
						}
						var valid5 = _errs18 === errors;
					} else {
						var valid5 = true;
					}
					if (valid5) {
						if (data.message !== undefined) {
							let data6 = data.message;
							const _errs19 = errors;
							const _errs20 = errors;
							if (errors === _errs20) {
								if (typeof data6 === "string") {
									if (func1(data6) < 1) {
										const err15 = {
											instancePath: instancePath + "/message",
											schemaPath: "common.schema.json#/$defs/Text/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										};
										if (vErrors === null) {
											vErrors = [err15];
										} else {
											vErrors.push(err15);
										}
										errors++;
									}
								} else {
									const err16 = {
										instancePath: instancePath + "/message",
										schemaPath: "common.schema.json#/$defs/Text/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									};
									if (vErrors === null) {
										vErrors = [err16];
									} else {
										vErrors.push(err16);
									}
									errors++;
								}
							}
							var valid5 = _errs19 === errors;
						} else {
							var valid5 = true;
						}
						if (valid5) {
							if (data.found !== undefined) {
								const _errs22 = errors;
								if (typeof data.found !== "string") {
									const err17 = {
										instancePath: instancePath + "/found",
										schemaPath: "#/oneOf/2/properties/found/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									};
									if (vErrors === null) {
										vErrors = [err17];
									} else {
										vErrors.push(err17);
									}
									errors++;
								}
								var valid5 = _errs22 === errors;
							} else {
								var valid5 = true;
							}
							if (valid5) {
								if (data.supported !== undefined) {
									const _errs24 = errors;
									if (typeof data.supported !== "string") {
										const err18 = {
											instancePath: instancePath + "/supported",
											schemaPath: "#/oneOf/2/properties/supported/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										};
										if (vErrors === null) {
											vErrors = [err18];
										} else {
											vErrors.push(err18);
										}
										errors++;
									}
									var valid5 = _errs24 === errors;
								} else {
									var valid5 = true;
								}
							}
						}
					}
				}
			} else {
				const err19 = {
					instancePath,
					schemaPath: "#/oneOf/2/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				};
				if (vErrors === null) {
					vErrors = [err19];
				} else {
					vErrors.push(err19);
				}
				errors++;
			}
		}
		var _valid0 = _errs16 === errors;
		if (_valid0 && valid0) {
			valid0 = false;
			passing0 = [passing0, 2];
		} else {
			if (_valid0) {
				valid0 = true;
				passing0 = 2;
				if (props0 !== true) {
					props0 = props0 || Object.create(emptyObj0);
					props0.code = true;
					props0.message = true;
					props0.found = true;
					props0.supported = true;
				}
			}
		}
	}
	if (!valid0) {
		const err20 = {
			instancePath,
			schemaPath: "#/oneOf",
			keyword: "oneOf",
			params: { passingSchemas: passing0 },
			message: "must match exactly one schema in oneOf",
		};
		if (vErrors === null) {
			vErrors = [err20];
		} else {
			vErrors.push(err20);
		}
		errors++;
		validate50.errors = vErrors;
		return false;
	} else {
		errors = _errs0;
		if (vErrors !== null) {
			if (_errs0) {
				vErrors.length = _errs0;
			} else {
				vErrors = null;
			}
		}
	}
	validate50.errors = vErrors;
	evaluated0.props = props0;
	return errors === 0;
}
validate50.evaluated = { dynamicProps: true, dynamicItems: false };
export const behaviorChange = validate51;
const schema104 = {
	$schema: "https://json-schema.org/draft/2020-12/schema",
	$id: "behavior-change.schema.json",
	title: "BehaviorChange",
	type: "object",
	required: [
		"id",
		"entity",
		"sectionId",
		"baseText",
		"proposedText",
		"origin",
		"evidenceIds",
		"verification",
		"anchors",
	],
	properties: {
		id: { $ref: "common.schema.json#/$defs/Id" },
		entity: {
			title: "BehaviorEntity",
			type: "object",
			required: ["kind", "id"],
			properties: {
				kind: { type: "string", enum: ["system", "subsystem", "file"] },
				id: { $ref: "common.schema.json#/$defs/Id" },
			},
		},
		sectionId: { $ref: "common.schema.json#/$defs/Id" },
		baseText: {
			description: "Null when the base has no authored text: Undocumented.",
			type: ["string", "null"],
		},
		proposedText: {
			description: "Null when the head removes the section.",
			type: ["string", "null"],
		},
		origin: { type: "string", enum: ["authored", "model"] },
		evidenceIds: { type: "array", items: { $ref: "common.schema.json#/$defs/Id" } },
		verification: { type: "string", enum: ["verified", "unverified", "failed"] },
		anchors: { type: "array", items: { $ref: "anchor.schema.json" } },
	},
};
function validate51(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	/*# sourceURL="behavior-change.schema.json" */ let vErrors = null;
	let errors = 0;
	const evaluated0 = validate51.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.id === undefined && (missing0 = "id")) ||
				(data.entity === undefined && (missing0 = "entity")) ||
				(data.sectionId === undefined && (missing0 = "sectionId")) ||
				(data.baseText === undefined && (missing0 = "baseText")) ||
				(data.proposedText === undefined && (missing0 = "proposedText")) ||
				(data.origin === undefined && (missing0 = "origin")) ||
				(data.evidenceIds === undefined && (missing0 = "evidenceIds")) ||
				(data.verification === undefined && (missing0 = "verification")) ||
				(data.anchors === undefined && (missing0 = "anchors"))
			) {
				validate51.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.id !== undefined) {
					let data0 = data.id;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate51.errors = [
									{
										instancePath: instancePath + "/id",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate51.errors = [
								{
									instancePath: instancePath + "/id",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.entity !== undefined) {
						let data1 = data.entity;
						const _errs4 = errors;
						if (errors === _errs4) {
							if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
								let missing1;
								if (
									(data1.kind === undefined && (missing1 = "kind")) ||
									(data1.id === undefined && (missing1 = "id"))
								) {
									validate51.errors = [
										{
											instancePath: instancePath + "/entity",
											schemaPath: "#/properties/entity/required",
											keyword: "required",
											params: { missingProperty: missing1 },
											message: "must have required property '" + missing1 + "'",
										},
									];
									return false;
								} else {
									if (data1.kind !== undefined) {
										let data2 = data1.kind;
										const _errs6 = errors;
										if (typeof data2 !== "string") {
											validate51.errors = [
												{
													instancePath: instancePath + "/entity/kind",
													schemaPath: "#/properties/entity/properties/kind/type",
													keyword: "type",
													params: { type: "string" },
													message: "must be string",
												},
											];
											return false;
										}
										if (!(data2 === "system" || data2 === "subsystem" || data2 === "file")) {
											validate51.errors = [
												{
													instancePath: instancePath + "/entity/kind",
													schemaPath: "#/properties/entity/properties/kind/enum",
													keyword: "enum",
													params: {
														allowedValues: schema104.properties.entity.properties.kind.enum,
													},
													message: "must be equal to one of the allowed values",
												},
											];
											return false;
										}
										var valid2 = _errs6 === errors;
									} else {
										var valid2 = true;
									}
									if (valid2) {
										if (data1.id !== undefined) {
											let data3 = data1.id;
											const _errs8 = errors;
											const _errs9 = errors;
											if (errors === _errs9) {
												if (typeof data3 === "string") {
													if (func1(data3) < 1) {
														validate51.errors = [
															{
																instancePath: instancePath + "/entity/id",
																schemaPath: "common.schema.json#/$defs/Id/minLength",
																keyword: "minLength",
																params: { limit: 1 },
																message: "must NOT have fewer than 1 characters",
															},
														];
														return false;
													}
												} else {
													validate51.errors = [
														{
															instancePath: instancePath + "/entity/id",
															schemaPath: "common.schema.json#/$defs/Id/type",
															keyword: "type",
															params: { type: "string" },
															message: "must be string",
														},
													];
													return false;
												}
											}
											var valid2 = _errs8 === errors;
										} else {
											var valid2 = true;
										}
									}
								}
							} else {
								validate51.errors = [
									{
										instancePath: instancePath + "/entity",
										schemaPath: "#/properties/entity/type",
										keyword: "type",
										params: { type: "object" },
										message: "must be object",
									},
								];
								return false;
							}
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.sectionId !== undefined) {
							let data4 = data.sectionId;
							const _errs11 = errors;
							const _errs12 = errors;
							if (errors === _errs12) {
								if (typeof data4 === "string") {
									if (func1(data4) < 1) {
										validate51.errors = [
											{
												instancePath: instancePath + "/sectionId",
												schemaPath: "common.schema.json#/$defs/Id/minLength",
												keyword: "minLength",
												params: { limit: 1 },
												message: "must NOT have fewer than 1 characters",
											},
										];
										return false;
									}
								} else {
									validate51.errors = [
										{
											instancePath: instancePath + "/sectionId",
											schemaPath: "common.schema.json#/$defs/Id/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										},
									];
									return false;
								}
							}
							var valid0 = _errs11 === errors;
						} else {
							var valid0 = true;
						}
						if (valid0) {
							if (data.baseText !== undefined) {
								let data5 = data.baseText;
								const _errs14 = errors;
								if (typeof data5 !== "string" && data5 !== null) {
									validate51.errors = [
										{
											instancePath: instancePath + "/baseText",
											schemaPath: "#/properties/baseText/type",
											keyword: "type",
											params: { type: schema104.properties.baseText.type },
											message: "must be string,null",
										},
									];
									return false;
								}
								var valid0 = _errs14 === errors;
							} else {
								var valid0 = true;
							}
							if (valid0) {
								if (data.proposedText !== undefined) {
									let data6 = data.proposedText;
									const _errs16 = errors;
									if (typeof data6 !== "string" && data6 !== null) {
										validate51.errors = [
											{
												instancePath: instancePath + "/proposedText",
												schemaPath: "#/properties/proposedText/type",
												keyword: "type",
												params: { type: schema104.properties.proposedText.type },
												message: "must be string,null",
											},
										];
										return false;
									}
									var valid0 = _errs16 === errors;
								} else {
									var valid0 = true;
								}
								if (valid0) {
									if (data.origin !== undefined) {
										let data7 = data.origin;
										const _errs18 = errors;
										if (typeof data7 !== "string") {
											validate51.errors = [
												{
													instancePath: instancePath + "/origin",
													schemaPath: "#/properties/origin/type",
													keyword: "type",
													params: { type: "string" },
													message: "must be string",
												},
											];
											return false;
										}
										if (!(data7 === "authored" || data7 === "model")) {
											validate51.errors = [
												{
													instancePath: instancePath + "/origin",
													schemaPath: "#/properties/origin/enum",
													keyword: "enum",
													params: { allowedValues: schema104.properties.origin.enum },
													message: "must be equal to one of the allowed values",
												},
											];
											return false;
										}
										var valid0 = _errs18 === errors;
									} else {
										var valid0 = true;
									}
									if (valid0) {
										if (data.evidenceIds !== undefined) {
											let data8 = data.evidenceIds;
											const _errs20 = errors;
											if (errors === _errs20) {
												if (Array.isArray(data8)) {
													var valid5 = true;
													const len0 = data8.length;
													for (let i0 = 0; i0 < len0; i0++) {
														let data9 = data8[i0];
														const _errs22 = errors;
														const _errs23 = errors;
														if (errors === _errs23) {
															if (typeof data9 === "string") {
																if (func1(data9) < 1) {
																	validate51.errors = [
																		{
																			instancePath: instancePath + "/evidenceIds/" + i0,
																			schemaPath: "common.schema.json#/$defs/Id/minLength",
																			keyword: "minLength",
																			params: { limit: 1 },
																			message: "must NOT have fewer than 1 characters",
																		},
																	];
																	return false;
																}
															} else {
																validate51.errors = [
																	{
																		instancePath: instancePath + "/evidenceIds/" + i0,
																		schemaPath: "common.schema.json#/$defs/Id/type",
																		keyword: "type",
																		params: { type: "string" },
																		message: "must be string",
																	},
																];
																return false;
															}
														}
														var valid5 = _errs22 === errors;
														if (!valid5) {
															break;
														}
													}
												} else {
													validate51.errors = [
														{
															instancePath: instancePath + "/evidenceIds",
															schemaPath: "#/properties/evidenceIds/type",
															keyword: "type",
															params: { type: "array" },
															message: "must be array",
														},
													];
													return false;
												}
											}
											var valid0 = _errs20 === errors;
										} else {
											var valid0 = true;
										}
										if (valid0) {
											if (data.verification !== undefined) {
												let data10 = data.verification;
												const _errs25 = errors;
												if (typeof data10 !== "string") {
													validate51.errors = [
														{
															instancePath: instancePath + "/verification",
															schemaPath: "#/properties/verification/type",
															keyword: "type",
															params: { type: "string" },
															message: "must be string",
														},
													];
													return false;
												}
												if (!(
													data10 === "verified" ||
													data10 === "unverified" ||
													data10 === "failed"
												)) {
													validate51.errors = [
														{
															instancePath: instancePath + "/verification",
															schemaPath: "#/properties/verification/enum",
															keyword: "enum",
															params: { allowedValues: schema104.properties.verification.enum },
															message: "must be equal to one of the allowed values",
														},
													];
													return false;
												}
												var valid0 = _errs25 === errors;
											} else {
												var valid0 = true;
											}
											if (valid0) {
												if (data.anchors !== undefined) {
													let data11 = data.anchors;
													const _errs27 = errors;
													if (errors === _errs27) {
														if (Array.isArray(data11)) {
															var valid7 = true;
															const len1 = data11.length;
															for (let i1 = 0; i1 < len1; i1++) {
																const _errs29 = errors;
																if (
																	!validate32(data11[i1], {
																		instancePath: instancePath + "/anchors/" + i1,
																		parentData: data11,
																		parentDataProperty: i1,
																		rootData,
																		dynamicAnchors,
																	})
																) {
																	vErrors =
																		vErrors === null
																			? validate32.errors
																			: vErrors.concat(validate32.errors);
																	errors = vErrors.length;
																}
																var valid7 = _errs29 === errors;
																if (!valid7) {
																	break;
																}
															}
														} else {
															validate51.errors = [
																{
																	instancePath: instancePath + "/anchors",
																	schemaPath: "#/properties/anchors/type",
																	keyword: "type",
																	params: { type: "array" },
																	message: "must be array",
																},
															];
															return false;
														}
													}
													var valid0 = _errs27 === errors;
												} else {
													var valid0 = true;
												}
											}
										}
									}
								}
							}
						}
					}
				}
			}
		} else {
			validate51.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate51.errors = vErrors;
	return errors === 0;
}
validate51.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{
		props: Object.assign(Object.create(emptyObj0), {
			id: true,
			entity: true,
			sectionId: true,
			baseText: true,
			proposedText: true,
			origin: true,
			evidenceIds: true,
			verification: true,
			anchors: true,
		}),
	},
);
export const checkRun = validate53;
const schema109 = {
	$schema: "https://json-schema.org/draft/2020-12/schema",
	$id: "check-run.schema.json",
	title: "CheckRun",
	description: "One check that ran on a revision, or still does.",
	type: "object",
	required: ["id", "name", "result", "revision", "output", "completedAt", "evidenceIds"],
	properties: {
		id: { $ref: "common.schema.json#/$defs/Id" },
		name: { $ref: "common.schema.json#/$defs/Text" },
		result: {
			type: "string",
			enum: ["pending", "passed", "failed", "warning", "cancelled", "skipped"],
		},
		revision: {
			description: "The revision it tested, which may not be the head.",
			$ref: "common.schema.json#/$defs/ObjectId",
		},
		output: { type: "string" },
		completedAt: {
			description: "Null until it finishes.",
			oneOf: [{ $ref: "common.schema.json#/$defs/Timestamp" }, { type: "null" }],
		},
		evidenceIds: {
			description: "The findings it supports.",
			type: "array",
			items: { $ref: "common.schema.json#/$defs/Id" },
		},
	},
};
const schema113 = {
	description: "A time in UTC, as RFC 3339 writes it.",
	type: "string",
	pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?Z$",
};
const pattern11 = new RegExp(
	"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?Z$",
	"u",
);
function validate53(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	/*# sourceURL="check-run.schema.json" */ let vErrors = null;
	let errors = 0;
	const evaluated0 = validate53.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.id === undefined && (missing0 = "id")) ||
				(data.name === undefined && (missing0 = "name")) ||
				(data.result === undefined && (missing0 = "result")) ||
				(data.revision === undefined && (missing0 = "revision")) ||
				(data.output === undefined && (missing0 = "output")) ||
				(data.completedAt === undefined && (missing0 = "completedAt")) ||
				(data.evidenceIds === undefined && (missing0 = "evidenceIds"))
			) {
				validate53.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.id !== undefined) {
					let data0 = data.id;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate53.errors = [
									{
										instancePath: instancePath + "/id",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate53.errors = [
								{
									instancePath: instancePath + "/id",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.name !== undefined) {
						let data1 = data.name;
						const _errs4 = errors;
						const _errs5 = errors;
						if (errors === _errs5) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									validate53.errors = [
										{
											instancePath: instancePath + "/name",
											schemaPath: "common.schema.json#/$defs/Text/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										},
									];
									return false;
								}
							} else {
								validate53.errors = [
									{
										instancePath: instancePath + "/name",
										schemaPath: "common.schema.json#/$defs/Text/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									},
								];
								return false;
							}
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.result !== undefined) {
							let data2 = data.result;
							const _errs7 = errors;
							if (typeof data2 !== "string") {
								validate53.errors = [
									{
										instancePath: instancePath + "/result",
										schemaPath: "#/properties/result/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									},
								];
								return false;
							}
							if (!(
								data2 === "pending" ||
								data2 === "passed" ||
								data2 === "failed" ||
								data2 === "warning" ||
								data2 === "cancelled" ||
								data2 === "skipped"
							)) {
								validate53.errors = [
									{
										instancePath: instancePath + "/result",
										schemaPath: "#/properties/result/enum",
										keyword: "enum",
										params: { allowedValues: schema109.properties.result.enum },
										message: "must be equal to one of the allowed values",
									},
								];
								return false;
							}
							var valid0 = _errs7 === errors;
						} else {
							var valid0 = true;
						}
						if (valid0) {
							if (data.revision !== undefined) {
								let data3 = data.revision;
								const _errs9 = errors;
								const _errs10 = errors;
								if (errors === _errs10) {
									if (typeof data3 === "string") {
										if (!pattern4.test(data3)) {
											validate53.errors = [
												{
													instancePath: instancePath + "/revision",
													schemaPath: "common.schema.json#/$defs/ObjectId/pattern",
													keyword: "pattern",
													params: { pattern: "^[0-9a-f]{40}([0-9a-f]{24})?$" },
													message: 'must match pattern "' + "^[0-9a-f]{40}([0-9a-f]{24})?$" + '"',
												},
											];
											return false;
										}
									} else {
										validate53.errors = [
											{
												instancePath: instancePath + "/revision",
												schemaPath: "common.schema.json#/$defs/ObjectId/type",
												keyword: "type",
												params: { type: "string" },
												message: "must be string",
											},
										];
										return false;
									}
								}
								var valid0 = _errs9 === errors;
							} else {
								var valid0 = true;
							}
							if (valid0) {
								if (data.output !== undefined) {
									const _errs12 = errors;
									if (typeof data.output !== "string") {
										validate53.errors = [
											{
												instancePath: instancePath + "/output",
												schemaPath: "#/properties/output/type",
												keyword: "type",
												params: { type: "string" },
												message: "must be string",
											},
										];
										return false;
									}
									var valid0 = _errs12 === errors;
								} else {
									var valid0 = true;
								}
								if (valid0) {
									if (data.completedAt !== undefined) {
										let data5 = data.completedAt;
										const _errs14 = errors;
										const _errs15 = errors;
										let valid4 = false;
										let passing0 = null;
										const _errs16 = errors;
										const _errs17 = errors;
										if (errors === _errs17) {
											if (typeof data5 === "string") {
												if (!pattern11.test(data5)) {
													const err0 = {
														instancePath: instancePath + "/completedAt",
														schemaPath: "common.schema.json#/$defs/Timestamp/pattern",
														keyword: "pattern",
														params: {
															pattern:
																"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?Z$",
														},
														message:
															'must match pattern "' +
															"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?Z$" +
															'"',
													};
													if (vErrors === null) {
														vErrors = [err0];
													} else {
														vErrors.push(err0);
													}
													errors++;
												}
											} else {
												const err1 = {
													instancePath: instancePath + "/completedAt",
													schemaPath: "common.schema.json#/$defs/Timestamp/type",
													keyword: "type",
													params: { type: "string" },
													message: "must be string",
												};
												if (vErrors === null) {
													vErrors = [err1];
												} else {
													vErrors.push(err1);
												}
												errors++;
											}
										}
										var _valid0 = _errs16 === errors;
										if (_valid0) {
											valid4 = true;
											passing0 = 0;
										}
										const _errs19 = errors;
										if (data5 !== null) {
											const err2 = {
												instancePath: instancePath + "/completedAt",
												schemaPath: "#/properties/completedAt/oneOf/1/type",
												keyword: "type",
												params: { type: "null" },
												message: "must be null",
											};
											if (vErrors === null) {
												vErrors = [err2];
											} else {
												vErrors.push(err2);
											}
											errors++;
										}
										var _valid0 = _errs19 === errors;
										if (_valid0 && valid4) {
											valid4 = false;
											passing0 = [passing0, 1];
										} else {
											if (_valid0) {
												valid4 = true;
												passing0 = 1;
											}
										}
										if (!valid4) {
											const err3 = {
												instancePath: instancePath + "/completedAt",
												schemaPath: "#/properties/completedAt/oneOf",
												keyword: "oneOf",
												params: { passingSchemas: passing0 },
												message: "must match exactly one schema in oneOf",
											};
											if (vErrors === null) {
												vErrors = [err3];
											} else {
												vErrors.push(err3);
											}
											errors++;
											validate53.errors = vErrors;
											return false;
										} else {
											errors = _errs15;
											if (vErrors !== null) {
												if (_errs15) {
													vErrors.length = _errs15;
												} else {
													vErrors = null;
												}
											}
										}
										var valid0 = _errs14 === errors;
									} else {
										var valid0 = true;
									}
									if (valid0) {
										if (data.evidenceIds !== undefined) {
											let data6 = data.evidenceIds;
											const _errs21 = errors;
											if (errors === _errs21) {
												if (Array.isArray(data6)) {
													var valid6 = true;
													const len0 = data6.length;
													for (let i0 = 0; i0 < len0; i0++) {
														let data7 = data6[i0];
														const _errs23 = errors;
														const _errs24 = errors;
														if (errors === _errs24) {
															if (typeof data7 === "string") {
																if (func1(data7) < 1) {
																	validate53.errors = [
																		{
																			instancePath: instancePath + "/evidenceIds/" + i0,
																			schemaPath: "common.schema.json#/$defs/Id/minLength",
																			keyword: "minLength",
																			params: { limit: 1 },
																			message: "must NOT have fewer than 1 characters",
																		},
																	];
																	return false;
																}
															} else {
																validate53.errors = [
																	{
																		instancePath: instancePath + "/evidenceIds/" + i0,
																		schemaPath: "common.schema.json#/$defs/Id/type",
																		keyword: "type",
																		params: { type: "string" },
																		message: "must be string",
																	},
																];
																return false;
															}
														}
														var valid6 = _errs23 === errors;
														if (!valid6) {
															break;
														}
													}
												} else {
													validate53.errors = [
														{
															instancePath: instancePath + "/evidenceIds",
															schemaPath: "#/properties/evidenceIds/type",
															keyword: "type",
															params: { type: "array" },
															message: "must be array",
														},
													];
													return false;
												}
											}
											var valid0 = _errs21 === errors;
										} else {
											var valid0 = true;
										}
									}
								}
							}
						}
					}
				}
			}
		} else {
			validate53.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate53.errors = vErrors;
	return errors === 0;
}
validate53.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{
		props: Object.assign(Object.create(emptyObj0), {
			id: true,
			name: true,
			result: true,
			revision: true,
			output: true,
			completedAt: true,
			evidenceIds: true,
		}),
	},
);
export const codespace = validate54;
const schema115 = {
	$schema: "https://json-schema.org/draft/2020-12/schema",
	$id: "codespace.schema.json",
	title: "Codespace",
	description:
		"The `codespace.json` at the root of a repository: its systems, their subsystems and the paths each one owns.",
	type: "object",
	required: ["version", "systems"],
	properties: {
		version: {
			description: "The version of this format. 1 is the only one so far.",
			type: "integer",
			minimum: 1,
			maximum: 4294967295,
			format: "uint32",
		},
		systems: { type: "array", items: { $ref: "#/$defs/CodespaceSystem" } },
	},
	$defs: {
		CodespaceId: {
			description: "No two systems share one, and no two subsystems do.",
			type: "string",
			pattern: "^[A-Za-z0-9][A-Za-z0-9._-]*$",
		},
		CodespaceSystem: {
			title: "CodespaceSystem",
			type: "object",
			required: ["id", "name", "subsystems"],
			properties: {
				id: { $ref: "#/$defs/CodespaceId" },
				name: { $ref: "common.schema.json#/$defs/Text" },
				subsystems: { type: "array", items: { $ref: "#/$defs/CodespaceSubsystem" } },
			},
		},
		CodespaceSubsystem: {
			title: "CodespaceSubsystem",
			type: "object",
			required: ["id", "name", "paths"],
			properties: {
				id: { $ref: "#/$defs/CodespaceId" },
				name: { $ref: "common.schema.json#/$defs/Text" },
				paths: {
					description:
						"Files, and folders with everything under them, from the root of the repository. A slash at the end is optional, and there are no wildcards.",
					type: "array",
					items: { $ref: "common.schema.json#/$defs/Text" },
				},
			},
		},
	},
};
const schema116 = {
	title: "CodespaceSystem",
	type: "object",
	required: ["id", "name", "subsystems"],
	properties: {
		id: { $ref: "#/$defs/CodespaceId" },
		name: { $ref: "common.schema.json#/$defs/Text" },
		subsystems: { type: "array", items: { $ref: "#/$defs/CodespaceSubsystem" } },
	},
};
const schema117 = {
	description: "No two systems share one, and no two subsystems do.",
	type: "string",
	pattern: "^[A-Za-z0-9][A-Za-z0-9._-]*$",
};
const pattern12 = new RegExp("^[A-Za-z0-9][A-Za-z0-9._-]*$", "u");
const schema119 = {
	title: "CodespaceSubsystem",
	type: "object",
	required: ["id", "name", "paths"],
	properties: {
		id: { $ref: "#/$defs/CodespaceId" },
		name: { $ref: "common.schema.json#/$defs/Text" },
		paths: {
			description:
				"Files, and folders with everything under them, from the root of the repository. A slash at the end is optional, and there are no wildcards.",
			type: "array",
			items: { $ref: "common.schema.json#/$defs/Text" },
		},
	},
};
function validate56(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate56.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.id === undefined && (missing0 = "id")) ||
				(data.name === undefined && (missing0 = "name")) ||
				(data.paths === undefined && (missing0 = "paths"))
			) {
				validate56.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.id !== undefined) {
					let data0 = data.id;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (!pattern12.test(data0)) {
								validate56.errors = [
									{
										instancePath: instancePath + "/id",
										schemaPath: "#/$defs/CodespaceId/pattern",
										keyword: "pattern",
										params: { pattern: "^[A-Za-z0-9][A-Za-z0-9._-]*$" },
										message: 'must match pattern "' + "^[A-Za-z0-9][A-Za-z0-9._-]*$" + '"',
									},
								];
								return false;
							}
						} else {
							validate56.errors = [
								{
									instancePath: instancePath + "/id",
									schemaPath: "#/$defs/CodespaceId/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.name !== undefined) {
						let data1 = data.name;
						const _errs4 = errors;
						const _errs5 = errors;
						if (errors === _errs5) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									validate56.errors = [
										{
											instancePath: instancePath + "/name",
											schemaPath: "common.schema.json#/$defs/Text/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										},
									];
									return false;
								}
							} else {
								validate56.errors = [
									{
										instancePath: instancePath + "/name",
										schemaPath: "common.schema.json#/$defs/Text/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									},
								];
								return false;
							}
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.paths !== undefined) {
							let data2 = data.paths;
							const _errs7 = errors;
							if (errors === _errs7) {
								if (Array.isArray(data2)) {
									var valid3 = true;
									const len0 = data2.length;
									for (let i0 = 0; i0 < len0; i0++) {
										let data3 = data2[i0];
										const _errs9 = errors;
										const _errs10 = errors;
										if (errors === _errs10) {
											if (typeof data3 === "string") {
												if (func1(data3) < 1) {
													validate56.errors = [
														{
															instancePath: instancePath + "/paths/" + i0,
															schemaPath: "common.schema.json#/$defs/Text/minLength",
															keyword: "minLength",
															params: { limit: 1 },
															message: "must NOT have fewer than 1 characters",
														},
													];
													return false;
												}
											} else {
												validate56.errors = [
													{
														instancePath: instancePath + "/paths/" + i0,
														schemaPath: "common.schema.json#/$defs/Text/type",
														keyword: "type",
														params: { type: "string" },
														message: "must be string",
													},
												];
												return false;
											}
										}
										var valid3 = _errs9 === errors;
										if (!valid3) {
											break;
										}
									}
								} else {
									validate56.errors = [
										{
											instancePath: instancePath + "/paths",
											schemaPath: "#/properties/paths/type",
											keyword: "type",
											params: { type: "array" },
											message: "must be array",
										},
									];
									return false;
								}
							}
							var valid0 = _errs7 === errors;
						} else {
							var valid0 = true;
						}
					}
				}
			}
		} else {
			validate56.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate56.errors = vErrors;
	return errors === 0;
}
validate56.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{ props: Object.assign(Object.create(emptyObj0), { id: true, name: true, paths: true }) },
);
function validate55(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate55.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.id === undefined && (missing0 = "id")) ||
				(data.name === undefined && (missing0 = "name")) ||
				(data.subsystems === undefined && (missing0 = "subsystems"))
			) {
				validate55.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.id !== undefined) {
					let data0 = data.id;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (!pattern12.test(data0)) {
								validate55.errors = [
									{
										instancePath: instancePath + "/id",
										schemaPath: "#/$defs/CodespaceId/pattern",
										keyword: "pattern",
										params: { pattern: "^[A-Za-z0-9][A-Za-z0-9._-]*$" },
										message: 'must match pattern "' + "^[A-Za-z0-9][A-Za-z0-9._-]*$" + '"',
									},
								];
								return false;
							}
						} else {
							validate55.errors = [
								{
									instancePath: instancePath + "/id",
									schemaPath: "#/$defs/CodespaceId/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.name !== undefined) {
						let data1 = data.name;
						const _errs4 = errors;
						const _errs5 = errors;
						if (errors === _errs5) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									validate55.errors = [
										{
											instancePath: instancePath + "/name",
											schemaPath: "common.schema.json#/$defs/Text/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										},
									];
									return false;
								}
							} else {
								validate55.errors = [
									{
										instancePath: instancePath + "/name",
										schemaPath: "common.schema.json#/$defs/Text/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									},
								];
								return false;
							}
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.subsystems !== undefined) {
							let data2 = data.subsystems;
							const _errs7 = errors;
							if (errors === _errs7) {
								if (Array.isArray(data2)) {
									var valid3 = true;
									const len0 = data2.length;
									for (let i0 = 0; i0 < len0; i0++) {
										const _errs9 = errors;
										if (
											!validate56(data2[i0], {
												instancePath: instancePath + "/subsystems/" + i0,
												parentData: data2,
												parentDataProperty: i0,
												rootData,
												dynamicAnchors,
											})
										) {
											vErrors =
												vErrors === null ? validate56.errors : vErrors.concat(validate56.errors);
											errors = vErrors.length;
										}
										var valid3 = _errs9 === errors;
										if (!valid3) {
											break;
										}
									}
								} else {
									validate55.errors = [
										{
											instancePath: instancePath + "/subsystems",
											schemaPath: "#/properties/subsystems/type",
											keyword: "type",
											params: { type: "array" },
											message: "must be array",
										},
									];
									return false;
								}
							}
							var valid0 = _errs7 === errors;
						} else {
							var valid0 = true;
						}
					}
				}
			}
		} else {
			validate55.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate55.errors = vErrors;
	return errors === 0;
}
validate55.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{ props: Object.assign(Object.create(emptyObj0), { id: true, name: true, subsystems: true }) },
);
function validate54(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	/*# sourceURL="codespace.schema.json" */ let vErrors = null;
	let errors = 0;
	const evaluated0 = validate54.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.version === undefined && (missing0 = "version")) ||
				(data.systems === undefined && (missing0 = "systems"))
			) {
				validate54.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.version !== undefined) {
					let data0 = data.version;
					const _errs1 = errors;
					if (!(typeof data0 == "number" && !(data0 % 1) && !isNaN(data0) && isFinite(data0))) {
						validate54.errors = [
							{
								instancePath: instancePath + "/version",
								schemaPath: "#/properties/version/type",
								keyword: "type",
								params: { type: "integer" },
								message: "must be integer",
							},
						];
						return false;
					}
					if (errors === _errs1) {
						if (typeof data0 == "number" && isFinite(data0)) {
							if (data0 > 4294967295 || isNaN(data0)) {
								validate54.errors = [
									{
										instancePath: instancePath + "/version",
										schemaPath: "#/properties/version/maximum",
										keyword: "maximum",
										params: { comparison: "<=", limit: 4294967295 },
										message: "must be <= 4294967295",
									},
								];
								return false;
							} else {
								if (data0 < 1 || isNaN(data0)) {
									validate54.errors = [
										{
											instancePath: instancePath + "/version",
											schemaPath: "#/properties/version/minimum",
											keyword: "minimum",
											params: { comparison: ">=", limit: 1 },
											message: "must be >= 1",
										},
									];
									return false;
								}
							}
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.systems !== undefined) {
						let data1 = data.systems;
						const _errs3 = errors;
						if (errors === _errs3) {
							if (Array.isArray(data1)) {
								var valid1 = true;
								const len0 = data1.length;
								for (let i0 = 0; i0 < len0; i0++) {
									const _errs5 = errors;
									if (
										!validate55(data1[i0], {
											instancePath: instancePath + "/systems/" + i0,
											parentData: data1,
											parentDataProperty: i0,
											rootData,
											dynamicAnchors,
										})
									) {
										vErrors =
											vErrors === null ? validate55.errors : vErrors.concat(validate55.errors);
										errors = vErrors.length;
									}
									var valid1 = _errs5 === errors;
									if (!valid1) {
										break;
									}
								}
							} else {
								validate54.errors = [
									{
										instancePath: instancePath + "/systems",
										schemaPath: "#/properties/systems/type",
										keyword: "type",
										params: { type: "array" },
										message: "must be array",
									},
								];
								return false;
							}
						}
						var valid0 = _errs3 === errors;
					} else {
						var valid0 = true;
					}
				}
			}
		} else {
			validate54.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate54.errors = vErrors;
	return errors === 0;
}
validate54.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{ props: Object.assign(Object.create(emptyObj0), { version: true, systems: true }) },
);
export const commit = validate59;
const schema123 = {
	$schema: "https://json-schema.org/draft/2020-12/schema",
	$id: "commit.schema.json",
	title: "Commit",
	description:
		"One commit of a pull request. Its files are the snapshot manifest of its own comparison.",
	type: "object",
	required: ["id", "comparisonId", "title", "author", "committedAt"],
	properties: {
		id: { description: "The commit's object ID.", $ref: "common.schema.json#/$defs/ObjectId" },
		comparisonId: {
			description: "The comparison from the commit's parent to the commit.",
			$ref: "common.schema.json#/$defs/Id",
		},
		title: { type: "string" },
		author: { $ref: "common.schema.json#/$defs/Text" },
		committedAt: { $ref: "common.schema.json#/$defs/Timestamp" },
	},
};
function validate59(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	/*# sourceURL="commit.schema.json" */ let vErrors = null;
	let errors = 0;
	const evaluated0 = validate59.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.id === undefined && (missing0 = "id")) ||
				(data.comparisonId === undefined && (missing0 = "comparisonId")) ||
				(data.title === undefined && (missing0 = "title")) ||
				(data.author === undefined && (missing0 = "author")) ||
				(data.committedAt === undefined && (missing0 = "committedAt"))
			) {
				validate59.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.id !== undefined) {
					let data0 = data.id;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (!pattern4.test(data0)) {
								validate59.errors = [
									{
										instancePath: instancePath + "/id",
										schemaPath: "common.schema.json#/$defs/ObjectId/pattern",
										keyword: "pattern",
										params: { pattern: "^[0-9a-f]{40}([0-9a-f]{24})?$" },
										message: 'must match pattern "' + "^[0-9a-f]{40}([0-9a-f]{24})?$" + '"',
									},
								];
								return false;
							}
						} else {
							validate59.errors = [
								{
									instancePath: instancePath + "/id",
									schemaPath: "common.schema.json#/$defs/ObjectId/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.comparisonId !== undefined) {
						let data1 = data.comparisonId;
						const _errs4 = errors;
						const _errs5 = errors;
						if (errors === _errs5) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									validate59.errors = [
										{
											instancePath: instancePath + "/comparisonId",
											schemaPath: "common.schema.json#/$defs/Id/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										},
									];
									return false;
								}
							} else {
								validate59.errors = [
									{
										instancePath: instancePath + "/comparisonId",
										schemaPath: "common.schema.json#/$defs/Id/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									},
								];
								return false;
							}
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.title !== undefined) {
							const _errs7 = errors;
							if (typeof data.title !== "string") {
								validate59.errors = [
									{
										instancePath: instancePath + "/title",
										schemaPath: "#/properties/title/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									},
								];
								return false;
							}
							var valid0 = _errs7 === errors;
						} else {
							var valid0 = true;
						}
						if (valid0) {
							if (data.author !== undefined) {
								let data3 = data.author;
								const _errs9 = errors;
								const _errs10 = errors;
								if (errors === _errs10) {
									if (typeof data3 === "string") {
										if (func1(data3) < 1) {
											validate59.errors = [
												{
													instancePath: instancePath + "/author",
													schemaPath: "common.schema.json#/$defs/Text/minLength",
													keyword: "minLength",
													params: { limit: 1 },
													message: "must NOT have fewer than 1 characters",
												},
											];
											return false;
										}
									} else {
										validate59.errors = [
											{
												instancePath: instancePath + "/author",
												schemaPath: "common.schema.json#/$defs/Text/type",
												keyword: "type",
												params: { type: "string" },
												message: "must be string",
											},
										];
										return false;
									}
								}
								var valid0 = _errs9 === errors;
							} else {
								var valid0 = true;
							}
							if (valid0) {
								if (data.committedAt !== undefined) {
									let data4 = data.committedAt;
									const _errs12 = errors;
									const _errs13 = errors;
									if (errors === _errs13) {
										if (typeof data4 === "string") {
											if (!pattern11.test(data4)) {
												validate59.errors = [
													{
														instancePath: instancePath + "/committedAt",
														schemaPath: "common.schema.json#/$defs/Timestamp/pattern",
														keyword: "pattern",
														params: {
															pattern:
																"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?Z$",
														},
														message:
															'must match pattern "' +
															"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?Z$" +
															'"',
													},
												];
												return false;
											}
										} else {
											validate59.errors = [
												{
													instancePath: instancePath + "/committedAt",
													schemaPath: "common.schema.json#/$defs/Timestamp/type",
													keyword: "type",
													params: { type: "string" },
													message: "must be string",
												},
											];
											return false;
										}
									}
									var valid0 = _errs12 === errors;
								} else {
									var valid0 = true;
								}
							}
						}
					}
				}
			}
		} else {
			validate59.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate59.errors = vErrors;
	return errors === 0;
}
validate59.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{
		props: Object.assign(Object.create(emptyObj0), {
			id: true,
			comparisonId: true,
			title: true,
			author: true,
			committedAt: true,
		}),
	},
);
export const comparison = validate60;
const schema128 = {
	$schema: "https://json-schema.org/draft/2020-12/schema",
	$id: "comparison.schema.json",
	title: "Comparison",
	description: "The pinned pair of revisions a review reads.",
	type: "object",
	required: [
		"id",
		"repositoryId",
		"targetTip",
		"base",
		"head",
		"method",
		"permissions",
		"engineVersion",
		"configurationVersion",
		"schemaVersion",
	],
	properties: {
		id: { $ref: "common.schema.json#/$defs/Id" },
		repositoryId: { $ref: "common.schema.json#/$defs/Id" },
		targetTip: { $ref: "common.schema.json#/$defs/ObjectId" },
		base: { $ref: "common.schema.json#/$defs/ObjectId" },
		head: { $ref: "common.schema.json#/$defs/ObjectId" },
		method: {
			description: "How the base was chosen.",
			type: "string",
			enum: ["merge-base", "provider", "explicit"],
		},
		permissions: {
			title: "ComparisonPermissions",
			description: "What the viewer may read of each revision.",
			type: "object",
			required: ["base", "head"],
			properties: {
				base: { $ref: "#/$defs/RevisionPermission" },
				head: { $ref: "#/$defs/RevisionPermission" },
			},
		},
		engineVersion: { $ref: "common.schema.json#/$defs/Text" },
		configurationVersion: { $ref: "common.schema.json#/$defs/Text" },
		schemaVersion: { $ref: "common.schema.json#/$defs/SchemaVersion" },
	},
	$defs: { RevisionPermission: { type: "string", enum: ["full", "metadata", "none"] } },
};
const schema134 = { type: "string", enum: ["full", "metadata", "none"] };
const schema138 = {
	description: "The contract version a document was written under.",
	type: "string",
	pattern: "^[0-9]+\\.[0-9]+\\.[0-9]+$",
};
const pattern19 = new RegExp("^[0-9]+\\.[0-9]+\\.[0-9]+$", "u");
function validate60(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	/*# sourceURL="comparison.schema.json" */ let vErrors = null;
	let errors = 0;
	const evaluated0 = validate60.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.id === undefined && (missing0 = "id")) ||
				(data.repositoryId === undefined && (missing0 = "repositoryId")) ||
				(data.targetTip === undefined && (missing0 = "targetTip")) ||
				(data.base === undefined && (missing0 = "base")) ||
				(data.head === undefined && (missing0 = "head")) ||
				(data.method === undefined && (missing0 = "method")) ||
				(data.permissions === undefined && (missing0 = "permissions")) ||
				(data.engineVersion === undefined && (missing0 = "engineVersion")) ||
				(data.configurationVersion === undefined && (missing0 = "configurationVersion")) ||
				(data.schemaVersion === undefined && (missing0 = "schemaVersion"))
			) {
				validate60.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.id !== undefined) {
					let data0 = data.id;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate60.errors = [
									{
										instancePath: instancePath + "/id",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate60.errors = [
								{
									instancePath: instancePath + "/id",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.repositoryId !== undefined) {
						let data1 = data.repositoryId;
						const _errs4 = errors;
						const _errs5 = errors;
						if (errors === _errs5) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									validate60.errors = [
										{
											instancePath: instancePath + "/repositoryId",
											schemaPath: "common.schema.json#/$defs/Id/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										},
									];
									return false;
								}
							} else {
								validate60.errors = [
									{
										instancePath: instancePath + "/repositoryId",
										schemaPath: "common.schema.json#/$defs/Id/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									},
								];
								return false;
							}
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.targetTip !== undefined) {
							let data2 = data.targetTip;
							const _errs7 = errors;
							const _errs8 = errors;
							if (errors === _errs8) {
								if (typeof data2 === "string") {
									if (!pattern4.test(data2)) {
										validate60.errors = [
											{
												instancePath: instancePath + "/targetTip",
												schemaPath: "common.schema.json#/$defs/ObjectId/pattern",
												keyword: "pattern",
												params: { pattern: "^[0-9a-f]{40}([0-9a-f]{24})?$" },
												message: 'must match pattern "' + "^[0-9a-f]{40}([0-9a-f]{24})?$" + '"',
											},
										];
										return false;
									}
								} else {
									validate60.errors = [
										{
											instancePath: instancePath + "/targetTip",
											schemaPath: "common.schema.json#/$defs/ObjectId/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										},
									];
									return false;
								}
							}
							var valid0 = _errs7 === errors;
						} else {
							var valid0 = true;
						}
						if (valid0) {
							if (data.base !== undefined) {
								let data3 = data.base;
								const _errs10 = errors;
								const _errs11 = errors;
								if (errors === _errs11) {
									if (typeof data3 === "string") {
										if (!pattern4.test(data3)) {
											validate60.errors = [
												{
													instancePath: instancePath + "/base",
													schemaPath: "common.schema.json#/$defs/ObjectId/pattern",
													keyword: "pattern",
													params: { pattern: "^[0-9a-f]{40}([0-9a-f]{24})?$" },
													message: 'must match pattern "' + "^[0-9a-f]{40}([0-9a-f]{24})?$" + '"',
												},
											];
											return false;
										}
									} else {
										validate60.errors = [
											{
												instancePath: instancePath + "/base",
												schemaPath: "common.schema.json#/$defs/ObjectId/type",
												keyword: "type",
												params: { type: "string" },
												message: "must be string",
											},
										];
										return false;
									}
								}
								var valid0 = _errs10 === errors;
							} else {
								var valid0 = true;
							}
							if (valid0) {
								if (data.head !== undefined) {
									let data4 = data.head;
									const _errs13 = errors;
									const _errs14 = errors;
									if (errors === _errs14) {
										if (typeof data4 === "string") {
											if (!pattern4.test(data4)) {
												validate60.errors = [
													{
														instancePath: instancePath + "/head",
														schemaPath: "common.schema.json#/$defs/ObjectId/pattern",
														keyword: "pattern",
														params: { pattern: "^[0-9a-f]{40}([0-9a-f]{24})?$" },
														message: 'must match pattern "' + "^[0-9a-f]{40}([0-9a-f]{24})?$" + '"',
													},
												];
												return false;
											}
										} else {
											validate60.errors = [
												{
													instancePath: instancePath + "/head",
													schemaPath: "common.schema.json#/$defs/ObjectId/type",
													keyword: "type",
													params: { type: "string" },
													message: "must be string",
												},
											];
											return false;
										}
									}
									var valid0 = _errs13 === errors;
								} else {
									var valid0 = true;
								}
								if (valid0) {
									if (data.method !== undefined) {
										let data5 = data.method;
										const _errs16 = errors;
										if (typeof data5 !== "string") {
											validate60.errors = [
												{
													instancePath: instancePath + "/method",
													schemaPath: "#/properties/method/type",
													keyword: "type",
													params: { type: "string" },
													message: "must be string",
												},
											];
											return false;
										}
										if (!(data5 === "merge-base" || data5 === "provider" || data5 === "explicit")) {
											validate60.errors = [
												{
													instancePath: instancePath + "/method",
													schemaPath: "#/properties/method/enum",
													keyword: "enum",
													params: { allowedValues: schema128.properties.method.enum },
													message: "must be equal to one of the allowed values",
												},
											];
											return false;
										}
										var valid0 = _errs16 === errors;
									} else {
										var valid0 = true;
									}
									if (valid0) {
										if (data.permissions !== undefined) {
											let data6 = data.permissions;
											const _errs18 = errors;
											if (errors === _errs18) {
												if (data6 && typeof data6 == "object" && !Array.isArray(data6)) {
													let missing1;
													if (
														(data6.base === undefined && (missing1 = "base")) ||
														(data6.head === undefined && (missing1 = "head"))
													) {
														validate60.errors = [
															{
																instancePath: instancePath + "/permissions",
																schemaPath: "#/properties/permissions/required",
																keyword: "required",
																params: { missingProperty: missing1 },
																message: "must have required property '" + missing1 + "'",
															},
														];
														return false;
													} else {
														if (data6.base !== undefined) {
															let data7 = data6.base;
															const _errs20 = errors;
															if (typeof data7 !== "string") {
																validate60.errors = [
																	{
																		instancePath: instancePath + "/permissions/base",
																		schemaPath: "#/$defs/RevisionPermission/type",
																		keyword: "type",
																		params: { type: "string" },
																		message: "must be string",
																	},
																];
																return false;
															}
															if (!(data7 === "full" || data7 === "metadata" || data7 === "none")) {
																validate60.errors = [
																	{
																		instancePath: instancePath + "/permissions/base",
																		schemaPath: "#/$defs/RevisionPermission/enum",
																		keyword: "enum",
																		params: { allowedValues: schema134.enum },
																		message: "must be equal to one of the allowed values",
																	},
																];
																return false;
															}
															var valid6 = _errs20 === errors;
														} else {
															var valid6 = true;
														}
														if (valid6) {
															if (data6.head !== undefined) {
																let data8 = data6.head;
																const _errs23 = errors;
																if (typeof data8 !== "string") {
																	validate60.errors = [
																		{
																			instancePath: instancePath + "/permissions/head",
																			schemaPath: "#/$defs/RevisionPermission/type",
																			keyword: "type",
																			params: { type: "string" },
																			message: "must be string",
																		},
																	];
																	return false;
																}
																if (!(
																	data8 === "full" ||
																	data8 === "metadata" ||
																	data8 === "none"
																)) {
																	validate60.errors = [
																		{
																			instancePath: instancePath + "/permissions/head",
																			schemaPath: "#/$defs/RevisionPermission/enum",
																			keyword: "enum",
																			params: { allowedValues: schema134.enum },
																			message: "must be equal to one of the allowed values",
																		},
																	];
																	return false;
																}
																var valid6 = _errs23 === errors;
															} else {
																var valid6 = true;
															}
														}
													}
												} else {
													validate60.errors = [
														{
															instancePath: instancePath + "/permissions",
															schemaPath: "#/properties/permissions/type",
															keyword: "type",
															params: { type: "object" },
															message: "must be object",
														},
													];
													return false;
												}
											}
											var valid0 = _errs18 === errors;
										} else {
											var valid0 = true;
										}
										if (valid0) {
											if (data.engineVersion !== undefined) {
												let data9 = data.engineVersion;
												const _errs26 = errors;
												const _errs27 = errors;
												if (errors === _errs27) {
													if (typeof data9 === "string") {
														if (func1(data9) < 1) {
															validate60.errors = [
																{
																	instancePath: instancePath + "/engineVersion",
																	schemaPath: "common.schema.json#/$defs/Text/minLength",
																	keyword: "minLength",
																	params: { limit: 1 },
																	message: "must NOT have fewer than 1 characters",
																},
															];
															return false;
														}
													} else {
														validate60.errors = [
															{
																instancePath: instancePath + "/engineVersion",
																schemaPath: "common.schema.json#/$defs/Text/type",
																keyword: "type",
																params: { type: "string" },
																message: "must be string",
															},
														];
														return false;
													}
												}
												var valid0 = _errs26 === errors;
											} else {
												var valid0 = true;
											}
											if (valid0) {
												if (data.configurationVersion !== undefined) {
													let data10 = data.configurationVersion;
													const _errs29 = errors;
													const _errs30 = errors;
													if (errors === _errs30) {
														if (typeof data10 === "string") {
															if (func1(data10) < 1) {
																validate60.errors = [
																	{
																		instancePath: instancePath + "/configurationVersion",
																		schemaPath: "common.schema.json#/$defs/Text/minLength",
																		keyword: "minLength",
																		params: { limit: 1 },
																		message: "must NOT have fewer than 1 characters",
																	},
																];
																return false;
															}
														} else {
															validate60.errors = [
																{
																	instancePath: instancePath + "/configurationVersion",
																	schemaPath: "common.schema.json#/$defs/Text/type",
																	keyword: "type",
																	params: { type: "string" },
																	message: "must be string",
																},
															];
															return false;
														}
													}
													var valid0 = _errs29 === errors;
												} else {
													var valid0 = true;
												}
												if (valid0) {
													if (data.schemaVersion !== undefined) {
														let data11 = data.schemaVersion;
														const _errs32 = errors;
														const _errs33 = errors;
														if (errors === _errs33) {
															if (typeof data11 === "string") {
																if (!pattern19.test(data11)) {
																	validate60.errors = [
																		{
																			instancePath: instancePath + "/schemaVersion",
																			schemaPath: "common.schema.json#/$defs/SchemaVersion/pattern",
																			keyword: "pattern",
																			params: { pattern: "^[0-9]+\\.[0-9]+\\.[0-9]+$" },
																			message:
																				'must match pattern "' + "^[0-9]+\\.[0-9]+\\.[0-9]+$" + '"',
																		},
																	];
																	return false;
																}
															} else {
																validate60.errors = [
																	{
																		instancePath: instancePath + "/schemaVersion",
																		schemaPath: "common.schema.json#/$defs/SchemaVersion/type",
																		keyword: "type",
																		params: { type: "string" },
																		message: "must be string",
																	},
																];
																return false;
															}
														}
														var valid0 = _errs32 === errors;
													} else {
														var valid0 = true;
													}
												}
											}
										}
									}
								}
							}
						}
					}
				}
			}
		} else {
			validate60.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate60.errors = vErrors;
	return errors === 0;
}
validate60.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{
		props: Object.assign(Object.create(emptyObj0), {
			id: true,
			repositoryId: true,
			targetTip: true,
			base: true,
			head: true,
			method: true,
			permissions: true,
			engineVersion: true,
			configurationVersion: true,
			schemaVersion: true,
		}),
	},
);
export const coverage = validate41;
export const evidence = validate61;
const schema139 = {
	title: "Evidence",
	description: "A check's result, a rule violation or a hypothesis, attached to a revision.",
	type: "object",
	required: ["id", "kind", "revision", "source", "recordedAt", "summary", "anchors"],
	properties: {
		id: { $ref: "common.schema.json#/$defs/Id" },
		kind: { type: "string", enum: ["check", "rule", "hypothesis"] },
		revision: { $ref: "common.schema.json#/$defs/ObjectId" },
		source: {
			type: "string",
			enum: ["personal-runner", "dedicated-runner", "managed-job", "independent-check"],
		},
		recordedAt: { $ref: "#/$defs/Timestamp" },
		summary: { type: "string" },
		anchors: { type: "array", items: { $ref: "anchor.schema.json" } },
	},
};
function validate61(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate61.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.id === undefined && (missing0 = "id")) ||
				(data.kind === undefined && (missing0 = "kind")) ||
				(data.revision === undefined && (missing0 = "revision")) ||
				(data.source === undefined && (missing0 = "source")) ||
				(data.recordedAt === undefined && (missing0 = "recordedAt")) ||
				(data.summary === undefined && (missing0 = "summary")) ||
				(data.anchors === undefined && (missing0 = "anchors"))
			) {
				validate61.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.id !== undefined) {
					let data0 = data.id;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate61.errors = [
									{
										instancePath: instancePath + "/id",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate61.errors = [
								{
									instancePath: instancePath + "/id",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.kind !== undefined) {
						let data1 = data.kind;
						const _errs4 = errors;
						if (typeof data1 !== "string") {
							validate61.errors = [
								{
									instancePath: instancePath + "/kind",
									schemaPath: "#/properties/kind/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
						if (!(data1 === "check" || data1 === "rule" || data1 === "hypothesis")) {
							validate61.errors = [
								{
									instancePath: instancePath + "/kind",
									schemaPath: "#/properties/kind/enum",
									keyword: "enum",
									params: { allowedValues: schema139.properties.kind.enum },
									message: "must be equal to one of the allowed values",
								},
							];
							return false;
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.revision !== undefined) {
							let data2 = data.revision;
							const _errs6 = errors;
							const _errs7 = errors;
							if (errors === _errs7) {
								if (typeof data2 === "string") {
									if (!pattern4.test(data2)) {
										validate61.errors = [
											{
												instancePath: instancePath + "/revision",
												schemaPath: "common.schema.json#/$defs/ObjectId/pattern",
												keyword: "pattern",
												params: { pattern: "^[0-9a-f]{40}([0-9a-f]{24})?$" },
												message: 'must match pattern "' + "^[0-9a-f]{40}([0-9a-f]{24})?$" + '"',
											},
										];
										return false;
									}
								} else {
									validate61.errors = [
										{
											instancePath: instancePath + "/revision",
											schemaPath: "common.schema.json#/$defs/ObjectId/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										},
									];
									return false;
								}
							}
							var valid0 = _errs6 === errors;
						} else {
							var valid0 = true;
						}
						if (valid0) {
							if (data.source !== undefined) {
								let data3 = data.source;
								const _errs9 = errors;
								if (typeof data3 !== "string") {
									validate61.errors = [
										{
											instancePath: instancePath + "/source",
											schemaPath: "#/properties/source/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										},
									];
									return false;
								}
								if (!(
									data3 === "personal-runner" ||
									data3 === "dedicated-runner" ||
									data3 === "managed-job" ||
									data3 === "independent-check"
								)) {
									validate61.errors = [
										{
											instancePath: instancePath + "/source",
											schemaPath: "#/properties/source/enum",
											keyword: "enum",
											params: { allowedValues: schema139.properties.source.enum },
											message: "must be equal to one of the allowed values",
										},
									];
									return false;
								}
								var valid0 = _errs9 === errors;
							} else {
								var valid0 = true;
							}
							if (valid0) {
								if (data.recordedAt !== undefined) {
									let data4 = data.recordedAt;
									const _errs11 = errors;
									const _errs12 = errors;
									if (errors === _errs12) {
										if (typeof data4 === "string") {
											if (!pattern11.test(data4)) {
												validate61.errors = [
													{
														instancePath: instancePath + "/recordedAt",
														schemaPath: "#/$defs/Timestamp/pattern",
														keyword: "pattern",
														params: {
															pattern:
																"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?Z$",
														},
														message:
															'must match pattern "' +
															"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?Z$" +
															'"',
													},
												];
												return false;
											}
										} else {
											validate61.errors = [
												{
													instancePath: instancePath + "/recordedAt",
													schemaPath: "#/$defs/Timestamp/type",
													keyword: "type",
													params: { type: "string" },
													message: "must be string",
												},
											];
											return false;
										}
									}
									var valid0 = _errs11 === errors;
								} else {
									var valid0 = true;
								}
								if (valid0) {
									if (data.summary !== undefined) {
										const _errs14 = errors;
										if (typeof data.summary !== "string") {
											validate61.errors = [
												{
													instancePath: instancePath + "/summary",
													schemaPath: "#/properties/summary/type",
													keyword: "type",
													params: { type: "string" },
													message: "must be string",
												},
											];
											return false;
										}
										var valid0 = _errs14 === errors;
									} else {
										var valid0 = true;
									}
									if (valid0) {
										if (data.anchors !== undefined) {
											let data6 = data.anchors;
											const _errs16 = errors;
											if (errors === _errs16) {
												if (Array.isArray(data6)) {
													var valid4 = true;
													const len0 = data6.length;
													for (let i0 = 0; i0 < len0; i0++) {
														const _errs18 = errors;
														if (
															!validate32(data6[i0], {
																instancePath: instancePath + "/anchors/" + i0,
																parentData: data6,
																parentDataProperty: i0,
																rootData,
																dynamicAnchors,
															})
														) {
															vErrors =
																vErrors === null
																	? validate32.errors
																	: vErrors.concat(validate32.errors);
															errors = vErrors.length;
														}
														var valid4 = _errs18 === errors;
														if (!valid4) {
															break;
														}
													}
												} else {
													validate61.errors = [
														{
															instancePath: instancePath + "/anchors",
															schemaPath: "#/properties/anchors/type",
															keyword: "type",
															params: { type: "array" },
															message: "must be array",
														},
													];
													return false;
												}
											}
											var valid0 = _errs16 === errors;
										} else {
											var valid0 = true;
										}
									}
								}
							}
						}
					}
				}
			}
		} else {
			validate61.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate61.errors = vErrors;
	return errors === 0;
}
validate61.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{
		props: Object.assign(Object.create(emptyObj0), {
			id: true,
			kind: true,
			revision: true,
			source: true,
			recordedAt: true,
			summary: true,
			anchors: true,
		}),
	},
);
export const fileChange = validate63;
const schema143 = {
	$schema: "https://json-schema.org/draft/2020-12/schema",
	$id: "file-change.schema.json",
	title: "FileChange",
	description: "One changed file. A side the change has no value for is null.",
	type: "object",
	required: [
		"fileId",
		"oldPath",
		"newPath",
		"oldBlob",
		"newBlob",
		"oldMode",
		"newMode",
		"status",
		"patch",
		"patchDigest",
		"ownerIds",
		"coverage",
	],
	properties: {
		fileId: { $ref: "common.schema.json#/$defs/Id" },
		oldPath: { type: ["string", "null"] },
		newPath: { type: ["string", "null"] },
		oldBlob: { oneOf: [{ $ref: "common.schema.json#/$defs/ObjectId" }, { type: "null" }] },
		newBlob: { oneOf: [{ $ref: "common.schema.json#/$defs/ObjectId" }, { type: "null" }] },
		oldMode: { oneOf: [{ $ref: "#/$defs/FileMode" }, { type: "null" }] },
		newMode: { oneOf: [{ $ref: "#/$defs/FileMode" }, { type: "null" }] },
		status: { type: "string", enum: ["added", "removed", "modified", "renamed"] },
		patch: {
			description:
				"Whether the patch text is all there, so missing text never reads as an empty diff.",
			type: "string",
			enum: ["complete", "truncated", "binary", "inaccessible"],
		},
		patchDigest: { $ref: "common.schema.json#/$defs/Digest" },
		ownerIds: {
			description: "Subsystem IDs: none for an unmapped file, two or more for ambiguous ownership.",
			type: "array",
			items: { $ref: "common.schema.json#/$defs/Id" },
		},
		coverage: { type: "string", enum: ["complete", "partial"] },
		changedLines: {
			title: "ChangedLines",
			description:
				"How many lines the change adds and removes. Left out when the text isn't there to count.",
			type: "object",
			required: ["added", "removed"],
			properties: {
				added: { type: "integer", minimum: 0, maximum: 4294967295, format: "uint32" },
				removed: { type: "integer", minimum: 0, maximum: 4294967295, format: "uint32" },
			},
		},
	},
	$defs: {
		FileMode: {
			description: "A Git file mode, like 100644.",
			type: "string",
			pattern: "^[0-7]{6}$",
		},
	},
};
const schema147 = {
	description: "A Git file mode, like 100644.",
	type: "string",
	pattern: "^[0-7]{6}$",
};
const pattern24 = new RegExp("^[0-7]{6}$", "u");
function validate63(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	/*# sourceURL="file-change.schema.json" */ let vErrors = null;
	let errors = 0;
	const evaluated0 = validate63.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.fileId === undefined && (missing0 = "fileId")) ||
				(data.oldPath === undefined && (missing0 = "oldPath")) ||
				(data.newPath === undefined && (missing0 = "newPath")) ||
				(data.oldBlob === undefined && (missing0 = "oldBlob")) ||
				(data.newBlob === undefined && (missing0 = "newBlob")) ||
				(data.oldMode === undefined && (missing0 = "oldMode")) ||
				(data.newMode === undefined && (missing0 = "newMode")) ||
				(data.status === undefined && (missing0 = "status")) ||
				(data.patch === undefined && (missing0 = "patch")) ||
				(data.patchDigest === undefined && (missing0 = "patchDigest")) ||
				(data.ownerIds === undefined && (missing0 = "ownerIds")) ||
				(data.coverage === undefined && (missing0 = "coverage"))
			) {
				validate63.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.fileId !== undefined) {
					let data0 = data.fileId;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate63.errors = [
									{
										instancePath: instancePath + "/fileId",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate63.errors = [
								{
									instancePath: instancePath + "/fileId",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.oldPath !== undefined) {
						let data1 = data.oldPath;
						const _errs4 = errors;
						if (typeof data1 !== "string" && data1 !== null) {
							validate63.errors = [
								{
									instancePath: instancePath + "/oldPath",
									schemaPath: "#/properties/oldPath/type",
									keyword: "type",
									params: { type: schema143.properties.oldPath.type },
									message: "must be string,null",
								},
							];
							return false;
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.newPath !== undefined) {
							let data2 = data.newPath;
							const _errs6 = errors;
							if (typeof data2 !== "string" && data2 !== null) {
								validate63.errors = [
									{
										instancePath: instancePath + "/newPath",
										schemaPath: "#/properties/newPath/type",
										keyword: "type",
										params: { type: schema143.properties.newPath.type },
										message: "must be string,null",
									},
								];
								return false;
							}
							var valid0 = _errs6 === errors;
						} else {
							var valid0 = true;
						}
						if (valid0) {
							if (data.oldBlob !== undefined) {
								let data3 = data.oldBlob;
								const _errs8 = errors;
								const _errs9 = errors;
								let valid2 = false;
								let passing0 = null;
								const _errs10 = errors;
								const _errs11 = errors;
								if (errors === _errs11) {
									if (typeof data3 === "string") {
										if (!pattern4.test(data3)) {
											const err0 = {
												instancePath: instancePath + "/oldBlob",
												schemaPath: "common.schema.json#/$defs/ObjectId/pattern",
												keyword: "pattern",
												params: { pattern: "^[0-9a-f]{40}([0-9a-f]{24})?$" },
												message: 'must match pattern "' + "^[0-9a-f]{40}([0-9a-f]{24})?$" + '"',
											};
											if (vErrors === null) {
												vErrors = [err0];
											} else {
												vErrors.push(err0);
											}
											errors++;
										}
									} else {
										const err1 = {
											instancePath: instancePath + "/oldBlob",
											schemaPath: "common.schema.json#/$defs/ObjectId/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										};
										if (vErrors === null) {
											vErrors = [err1];
										} else {
											vErrors.push(err1);
										}
										errors++;
									}
								}
								var _valid0 = _errs10 === errors;
								if (_valid0) {
									valid2 = true;
									passing0 = 0;
								}
								const _errs13 = errors;
								if (data3 !== null) {
									const err2 = {
										instancePath: instancePath + "/oldBlob",
										schemaPath: "#/properties/oldBlob/oneOf/1/type",
										keyword: "type",
										params: { type: "null" },
										message: "must be null",
									};
									if (vErrors === null) {
										vErrors = [err2];
									} else {
										vErrors.push(err2);
									}
									errors++;
								}
								var _valid0 = _errs13 === errors;
								if (_valid0 && valid2) {
									valid2 = false;
									passing0 = [passing0, 1];
								} else {
									if (_valid0) {
										valid2 = true;
										passing0 = 1;
									}
								}
								if (!valid2) {
									const err3 = {
										instancePath: instancePath + "/oldBlob",
										schemaPath: "#/properties/oldBlob/oneOf",
										keyword: "oneOf",
										params: { passingSchemas: passing0 },
										message: "must match exactly one schema in oneOf",
									};
									if (vErrors === null) {
										vErrors = [err3];
									} else {
										vErrors.push(err3);
									}
									errors++;
									validate63.errors = vErrors;
									return false;
								} else {
									errors = _errs9;
									if (vErrors !== null) {
										if (_errs9) {
											vErrors.length = _errs9;
										} else {
											vErrors = null;
										}
									}
								}
								var valid0 = _errs8 === errors;
							} else {
								var valid0 = true;
							}
							if (valid0) {
								if (data.newBlob !== undefined) {
									let data4 = data.newBlob;
									const _errs15 = errors;
									const _errs16 = errors;
									let valid4 = false;
									let passing1 = null;
									const _errs17 = errors;
									const _errs18 = errors;
									if (errors === _errs18) {
										if (typeof data4 === "string") {
											if (!pattern4.test(data4)) {
												const err4 = {
													instancePath: instancePath + "/newBlob",
													schemaPath: "common.schema.json#/$defs/ObjectId/pattern",
													keyword: "pattern",
													params: { pattern: "^[0-9a-f]{40}([0-9a-f]{24})?$" },
													message: 'must match pattern "' + "^[0-9a-f]{40}([0-9a-f]{24})?$" + '"',
												};
												if (vErrors === null) {
													vErrors = [err4];
												} else {
													vErrors.push(err4);
												}
												errors++;
											}
										} else {
											const err5 = {
												instancePath: instancePath + "/newBlob",
												schemaPath: "common.schema.json#/$defs/ObjectId/type",
												keyword: "type",
												params: { type: "string" },
												message: "must be string",
											};
											if (vErrors === null) {
												vErrors = [err5];
											} else {
												vErrors.push(err5);
											}
											errors++;
										}
									}
									var _valid1 = _errs17 === errors;
									if (_valid1) {
										valid4 = true;
										passing1 = 0;
									}
									const _errs20 = errors;
									if (data4 !== null) {
										const err6 = {
											instancePath: instancePath + "/newBlob",
											schemaPath: "#/properties/newBlob/oneOf/1/type",
											keyword: "type",
											params: { type: "null" },
											message: "must be null",
										};
										if (vErrors === null) {
											vErrors = [err6];
										} else {
											vErrors.push(err6);
										}
										errors++;
									}
									var _valid1 = _errs20 === errors;
									if (_valid1 && valid4) {
										valid4 = false;
										passing1 = [passing1, 1];
									} else {
										if (_valid1) {
											valid4 = true;
											passing1 = 1;
										}
									}
									if (!valid4) {
										const err7 = {
											instancePath: instancePath + "/newBlob",
											schemaPath: "#/properties/newBlob/oneOf",
											keyword: "oneOf",
											params: { passingSchemas: passing1 },
											message: "must match exactly one schema in oneOf",
										};
										if (vErrors === null) {
											vErrors = [err7];
										} else {
											vErrors.push(err7);
										}
										errors++;
										validate63.errors = vErrors;
										return false;
									} else {
										errors = _errs16;
										if (vErrors !== null) {
											if (_errs16) {
												vErrors.length = _errs16;
											} else {
												vErrors = null;
											}
										}
									}
									var valid0 = _errs15 === errors;
								} else {
									var valid0 = true;
								}
								if (valid0) {
									if (data.oldMode !== undefined) {
										let data5 = data.oldMode;
										const _errs22 = errors;
										const _errs23 = errors;
										let valid6 = false;
										let passing2 = null;
										const _errs24 = errors;
										const _errs25 = errors;
										if (errors === _errs25) {
											if (typeof data5 === "string") {
												if (!pattern24.test(data5)) {
													const err8 = {
														instancePath: instancePath + "/oldMode",
														schemaPath: "#/$defs/FileMode/pattern",
														keyword: "pattern",
														params: { pattern: "^[0-7]{6}$" },
														message: 'must match pattern "' + "^[0-7]{6}$" + '"',
													};
													if (vErrors === null) {
														vErrors = [err8];
													} else {
														vErrors.push(err8);
													}
													errors++;
												}
											} else {
												const err9 = {
													instancePath: instancePath + "/oldMode",
													schemaPath: "#/$defs/FileMode/type",
													keyword: "type",
													params: { type: "string" },
													message: "must be string",
												};
												if (vErrors === null) {
													vErrors = [err9];
												} else {
													vErrors.push(err9);
												}
												errors++;
											}
										}
										var _valid2 = _errs24 === errors;
										if (_valid2) {
											valid6 = true;
											passing2 = 0;
										}
										const _errs27 = errors;
										if (data5 !== null) {
											const err10 = {
												instancePath: instancePath + "/oldMode",
												schemaPath: "#/properties/oldMode/oneOf/1/type",
												keyword: "type",
												params: { type: "null" },
												message: "must be null",
											};
											if (vErrors === null) {
												vErrors = [err10];
											} else {
												vErrors.push(err10);
											}
											errors++;
										}
										var _valid2 = _errs27 === errors;
										if (_valid2 && valid6) {
											valid6 = false;
											passing2 = [passing2, 1];
										} else {
											if (_valid2) {
												valid6 = true;
												passing2 = 1;
											}
										}
										if (!valid6) {
											const err11 = {
												instancePath: instancePath + "/oldMode",
												schemaPath: "#/properties/oldMode/oneOf",
												keyword: "oneOf",
												params: { passingSchemas: passing2 },
												message: "must match exactly one schema in oneOf",
											};
											if (vErrors === null) {
												vErrors = [err11];
											} else {
												vErrors.push(err11);
											}
											errors++;
											validate63.errors = vErrors;
											return false;
										} else {
											errors = _errs23;
											if (vErrors !== null) {
												if (_errs23) {
													vErrors.length = _errs23;
												} else {
													vErrors = null;
												}
											}
										}
										var valid0 = _errs22 === errors;
									} else {
										var valid0 = true;
									}
									if (valid0) {
										if (data.newMode !== undefined) {
											let data6 = data.newMode;
											const _errs29 = errors;
											const _errs30 = errors;
											let valid8 = false;
											let passing3 = null;
											const _errs31 = errors;
											const _errs32 = errors;
											if (errors === _errs32) {
												if (typeof data6 === "string") {
													if (!pattern24.test(data6)) {
														const err12 = {
															instancePath: instancePath + "/newMode",
															schemaPath: "#/$defs/FileMode/pattern",
															keyword: "pattern",
															params: { pattern: "^[0-7]{6}$" },
															message: 'must match pattern "' + "^[0-7]{6}$" + '"',
														};
														if (vErrors === null) {
															vErrors = [err12];
														} else {
															vErrors.push(err12);
														}
														errors++;
													}
												} else {
													const err13 = {
														instancePath: instancePath + "/newMode",
														schemaPath: "#/$defs/FileMode/type",
														keyword: "type",
														params: { type: "string" },
														message: "must be string",
													};
													if (vErrors === null) {
														vErrors = [err13];
													} else {
														vErrors.push(err13);
													}
													errors++;
												}
											}
											var _valid3 = _errs31 === errors;
											if (_valid3) {
												valid8 = true;
												passing3 = 0;
											}
											const _errs34 = errors;
											if (data6 !== null) {
												const err14 = {
													instancePath: instancePath + "/newMode",
													schemaPath: "#/properties/newMode/oneOf/1/type",
													keyword: "type",
													params: { type: "null" },
													message: "must be null",
												};
												if (vErrors === null) {
													vErrors = [err14];
												} else {
													vErrors.push(err14);
												}
												errors++;
											}
											var _valid3 = _errs34 === errors;
											if (_valid3 && valid8) {
												valid8 = false;
												passing3 = [passing3, 1];
											} else {
												if (_valid3) {
													valid8 = true;
													passing3 = 1;
												}
											}
											if (!valid8) {
												const err15 = {
													instancePath: instancePath + "/newMode",
													schemaPath: "#/properties/newMode/oneOf",
													keyword: "oneOf",
													params: { passingSchemas: passing3 },
													message: "must match exactly one schema in oneOf",
												};
												if (vErrors === null) {
													vErrors = [err15];
												} else {
													vErrors.push(err15);
												}
												errors++;
												validate63.errors = vErrors;
												return false;
											} else {
												errors = _errs30;
												if (vErrors !== null) {
													if (_errs30) {
														vErrors.length = _errs30;
													} else {
														vErrors = null;
													}
												}
											}
											var valid0 = _errs29 === errors;
										} else {
											var valid0 = true;
										}
										if (valid0) {
											if (data.status !== undefined) {
												let data7 = data.status;
												const _errs36 = errors;
												if (typeof data7 !== "string") {
													validate63.errors = [
														{
															instancePath: instancePath + "/status",
															schemaPath: "#/properties/status/type",
															keyword: "type",
															params: { type: "string" },
															message: "must be string",
														},
													];
													return false;
												}
												if (!(
													data7 === "added" ||
													data7 === "removed" ||
													data7 === "modified" ||
													data7 === "renamed"
												)) {
													validate63.errors = [
														{
															instancePath: instancePath + "/status",
															schemaPath: "#/properties/status/enum",
															keyword: "enum",
															params: { allowedValues: schema143.properties.status.enum },
															message: "must be equal to one of the allowed values",
														},
													];
													return false;
												}
												var valid0 = _errs36 === errors;
											} else {
												var valid0 = true;
											}
											if (valid0) {
												if (data.patch !== undefined) {
													let data8 = data.patch;
													const _errs38 = errors;
													if (typeof data8 !== "string") {
														validate63.errors = [
															{
																instancePath: instancePath + "/patch",
																schemaPath: "#/properties/patch/type",
																keyword: "type",
																params: { type: "string" },
																message: "must be string",
															},
														];
														return false;
													}
													if (!(
														data8 === "complete" ||
														data8 === "truncated" ||
														data8 === "binary" ||
														data8 === "inaccessible"
													)) {
														validate63.errors = [
															{
																instancePath: instancePath + "/patch",
																schemaPath: "#/properties/patch/enum",
																keyword: "enum",
																params: { allowedValues: schema143.properties.patch.enum },
																message: "must be equal to one of the allowed values",
															},
														];
														return false;
													}
													var valid0 = _errs38 === errors;
												} else {
													var valid0 = true;
												}
												if (valid0) {
													if (data.patchDigest !== undefined) {
														let data9 = data.patchDigest;
														const _errs40 = errors;
														const _errs41 = errors;
														if (errors === _errs41) {
															if (typeof data9 === "string") {
																if (!pattern9.test(data9)) {
																	validate63.errors = [
																		{
																			instancePath: instancePath + "/patchDigest",
																			schemaPath: "common.schema.json#/$defs/Digest/pattern",
																			keyword: "pattern",
																			params: { pattern: "^sha256:[0-9a-f]{64}$" },
																			message:
																				'must match pattern "' + "^sha256:[0-9a-f]{64}$" + '"',
																		},
																	];
																	return false;
																}
															} else {
																validate63.errors = [
																	{
																		instancePath: instancePath + "/patchDigest",
																		schemaPath: "common.schema.json#/$defs/Digest/type",
																		keyword: "type",
																		params: { type: "string" },
																		message: "must be string",
																	},
																];
																return false;
															}
														}
														var valid0 = _errs40 === errors;
													} else {
														var valid0 = true;
													}
													if (valid0) {
														if (data.ownerIds !== undefined) {
															let data10 = data.ownerIds;
															const _errs43 = errors;
															if (errors === _errs43) {
																if (Array.isArray(data10)) {
																	var valid11 = true;
																	const len0 = data10.length;
																	for (let i0 = 0; i0 < len0; i0++) {
																		let data11 = data10[i0];
																		const _errs45 = errors;
																		const _errs46 = errors;
																		if (errors === _errs46) {
																			if (typeof data11 === "string") {
																				if (func1(data11) < 1) {
																					validate63.errors = [
																						{
																							instancePath: instancePath + "/ownerIds/" + i0,
																							schemaPath: "common.schema.json#/$defs/Id/minLength",
																							keyword: "minLength",
																							params: { limit: 1 },
																							message: "must NOT have fewer than 1 characters",
																						},
																					];
																					return false;
																				}
																			} else {
																				validate63.errors = [
																					{
																						instancePath: instancePath + "/ownerIds/" + i0,
																						schemaPath: "common.schema.json#/$defs/Id/type",
																						keyword: "type",
																						params: { type: "string" },
																						message: "must be string",
																					},
																				];
																				return false;
																			}
																		}
																		var valid11 = _errs45 === errors;
																		if (!valid11) {
																			break;
																		}
																	}
																} else {
																	validate63.errors = [
																		{
																			instancePath: instancePath + "/ownerIds",
																			schemaPath: "#/properties/ownerIds/type",
																			keyword: "type",
																			params: { type: "array" },
																			message: "must be array",
																		},
																	];
																	return false;
																}
															}
															var valid0 = _errs43 === errors;
														} else {
															var valid0 = true;
														}
														if (valid0) {
															if (data.coverage !== undefined) {
																let data12 = data.coverage;
																const _errs48 = errors;
																if (typeof data12 !== "string") {
																	validate63.errors = [
																		{
																			instancePath: instancePath + "/coverage",
																			schemaPath: "#/properties/coverage/type",
																			keyword: "type",
																			params: { type: "string" },
																			message: "must be string",
																		},
																	];
																	return false;
																}
																if (!(data12 === "complete" || data12 === "partial")) {
																	validate63.errors = [
																		{
																			instancePath: instancePath + "/coverage",
																			schemaPath: "#/properties/coverage/enum",
																			keyword: "enum",
																			params: { allowedValues: schema143.properties.coverage.enum },
																			message: "must be equal to one of the allowed values",
																		},
																	];
																	return false;
																}
																var valid0 = _errs48 === errors;
															} else {
																var valid0 = true;
															}
															if (valid0) {
																if (data.changedLines !== undefined) {
																	let data13 = data.changedLines;
																	const _errs50 = errors;
																	if (errors === _errs50) {
																		if (
																			data13 &&
																			typeof data13 == "object" &&
																			!Array.isArray(data13)
																		) {
																			let missing1;
																			if (
																				(data13.added === undefined && (missing1 = "added")) ||
																				(data13.removed === undefined && (missing1 = "removed"))
																			) {
																				validate63.errors = [
																					{
																						instancePath: instancePath + "/changedLines",
																						schemaPath: "#/properties/changedLines/required",
																						keyword: "required",
																						params: { missingProperty: missing1 },
																						message:
																							"must have required property '" + missing1 + "'",
																					},
																				];
																				return false;
																			} else {
																				if (data13.added !== undefined) {
																					let data14 = data13.added;
																					const _errs52 = errors;
																					if (!(
																						typeof data14 == "number" &&
																						!(data14 % 1) &&
																						!isNaN(data14) &&
																						isFinite(data14)
																					)) {
																						validate63.errors = [
																							{
																								instancePath: instancePath + "/changedLines/added",
																								schemaPath:
																									"#/properties/changedLines/properties/added/type",
																								keyword: "type",
																								params: { type: "integer" },
																								message: "must be integer",
																							},
																						];
																						return false;
																					}
																					if (errors === _errs52) {
																						if (typeof data14 == "number" && isFinite(data14)) {
																							if (data14 > 4294967295 || isNaN(data14)) {
																								validate63.errors = [
																									{
																										instancePath:
																											instancePath + "/changedLines/added",
																										schemaPath:
																											"#/properties/changedLines/properties/added/maximum",
																										keyword: "maximum",
																										params: { comparison: "<=", limit: 4294967295 },
																										message: "must be <= 4294967295",
																									},
																								];
																								return false;
																							} else {
																								if (data14 < 0 || isNaN(data14)) {
																									validate63.errors = [
																										{
																											instancePath:
																												instancePath + "/changedLines/added",
																											schemaPath:
																												"#/properties/changedLines/properties/added/minimum",
																											keyword: "minimum",
																											params: { comparison: ">=", limit: 0 },
																											message: "must be >= 0",
																										},
																									];
																									return false;
																								}
																							}
																						}
																					}
																					var valid13 = _errs52 === errors;
																				} else {
																					var valid13 = true;
																				}
																				if (valid13) {
																					if (data13.removed !== undefined) {
																						let data15 = data13.removed;
																						const _errs54 = errors;
																						if (!(
																							typeof data15 == "number" &&
																							!(data15 % 1) &&
																							!isNaN(data15) &&
																							isFinite(data15)
																						)) {
																							validate63.errors = [
																								{
																									instancePath:
																										instancePath + "/changedLines/removed",
																									schemaPath:
																										"#/properties/changedLines/properties/removed/type",
																									keyword: "type",
																									params: { type: "integer" },
																									message: "must be integer",
																								},
																							];
																							return false;
																						}
																						if (errors === _errs54) {
																							if (typeof data15 == "number" && isFinite(data15)) {
																								if (data15 > 4294967295 || isNaN(data15)) {
																									validate63.errors = [
																										{
																											instancePath:
																												instancePath + "/changedLines/removed",
																											schemaPath:
																												"#/properties/changedLines/properties/removed/maximum",
																											keyword: "maximum",
																											params: {
																												comparison: "<=",
																												limit: 4294967295,
																											},
																											message: "must be <= 4294967295",
																										},
																									];
																									return false;
																								} else {
																									if (data15 < 0 || isNaN(data15)) {
																										validate63.errors = [
																											{
																												instancePath:
																													instancePath + "/changedLines/removed",
																												schemaPath:
																													"#/properties/changedLines/properties/removed/minimum",
																												keyword: "minimum",
																												params: { comparison: ">=", limit: 0 },
																												message: "must be >= 0",
																											},
																										];
																										return false;
																									}
																								}
																							}
																						}
																						var valid13 = _errs54 === errors;
																					} else {
																						var valid13 = true;
																					}
																				}
																			}
																		} else {
																			validate63.errors = [
																				{
																					instancePath: instancePath + "/changedLines",
																					schemaPath: "#/properties/changedLines/type",
																					keyword: "type",
																					params: { type: "object" },
																					message: "must be object",
																				},
																			];
																			return false;
																		}
																	}
																	var valid0 = _errs50 === errors;
																} else {
																	var valid0 = true;
																}
															}
														}
													}
												}
											}
										}
									}
								}
							}
						}
					}
				}
			}
		} else {
			validate63.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate63.errors = vErrors;
	return errors === 0;
}
validate63.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{
		props: Object.assign(Object.create(emptyObj0), {
			fileId: true,
			oldPath: true,
			newPath: true,
			oldBlob: true,
			newBlob: true,
			oldMode: true,
			newMode: true,
			status: true,
			patch: true,
			patchDigest: true,
			ownerIds: true,
			coverage: true,
			changedLines: true,
		}),
	},
);
export const filePatch = validate64;
const schema151 = {
	$schema: "https://json-schema.org/draft/2020-12/schema",
	$id: "file-patch.schema.json",
	title: "FilePatch",
	description:
		"One changed file's diff, computed from the exact text of its two blobs, or the reason there is none.",
	type: "object",
	required: ["comparisonId", "fileId", "patchDigest", "content"],
	properties: {
		comparisonId: { $ref: "common.schema.json#/$defs/Id" },
		fileId: { $ref: "common.schema.json#/$defs/Id" },
		patchDigest: { $ref: "common.schema.json#/$defs/Digest" },
		content: {
			oneOf: [
				{
					title: "HunksContent",
					type: "object",
					required: ["kind", "hunks"],
					properties: {
						kind: { const: "hunks" },
						hunks: {
							description:
								"Empty when both sides have the same text, so only the path or the mode changed.",
							type: "array",
							items: { $ref: "#/$defs/PatchHunk" },
						},
					},
				},
				{
					title: "UnavailableContent",
					type: "object",
					required: ["kind", "reason"],
					properties: {
						kind: { const: "unavailable" },
						reason: { type: "string", enum: ["truncated", "binary", "inaccessible"] },
					},
				},
			],
		},
	},
	$defs: {
		PatchHunk: {
			title: "PatchHunk",
			description: "Changed lines that are near each other, with the unchanged lines around them.",
			type: "object",
			required: ["oldStart", "newStart", "lines"],
			properties: {
				oldStart: {
					description:
						"The number of the hunk's first line on the old side, or 1 when that side has no text.",
					type: "integer",
					minimum: 1,
					maximum: 4294967295,
					format: "uint32",
				},
				newStart: {
					description:
						"The number of the hunk's first line on the new side, or 1 when that side has no text.",
					type: "integer",
					minimum: 1,
					maximum: 4294967295,
					format: "uint32",
				},
				lines: { type: "array", items: { $ref: "#/$defs/PatchLine" } },
			},
		},
		PatchLine: {
			title: "PatchLine",
			type: "object",
			required: ["kind", "text"],
			properties: {
				kind: { type: "string", enum: ["context", "added", "removed"] },
				text: {
					description: "The line with its `\\n`, which a file's last line may lack.",
					$ref: "common.schema.json#/$defs/Text",
				},
			},
		},
	},
};
const schema155 = {
	title: "PatchHunk",
	description: "Changed lines that are near each other, with the unchanged lines around them.",
	type: "object",
	required: ["oldStart", "newStart", "lines"],
	properties: {
		oldStart: {
			description:
				"The number of the hunk's first line on the old side, or 1 when that side has no text.",
			type: "integer",
			minimum: 1,
			maximum: 4294967295,
			format: "uint32",
		},
		newStart: {
			description:
				"The number of the hunk's first line on the new side, or 1 when that side has no text.",
			type: "integer",
			minimum: 1,
			maximum: 4294967295,
			format: "uint32",
		},
		lines: { type: "array", items: { $ref: "#/$defs/PatchLine" } },
	},
};
const schema156 = {
	title: "PatchLine",
	type: "object",
	required: ["kind", "text"],
	properties: {
		kind: { type: "string", enum: ["context", "added", "removed"] },
		text: {
			description: "The line with its `\\n`, which a file's last line may lack.",
			$ref: "common.schema.json#/$defs/Text",
		},
	},
};
function validate66(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate66.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.kind === undefined && (missing0 = "kind")) ||
				(data.text === undefined && (missing0 = "text"))
			) {
				validate66.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.kind !== undefined) {
					let data0 = data.kind;
					const _errs1 = errors;
					if (typeof data0 !== "string") {
						validate66.errors = [
							{
								instancePath: instancePath + "/kind",
								schemaPath: "#/properties/kind/type",
								keyword: "type",
								params: { type: "string" },
								message: "must be string",
							},
						];
						return false;
					}
					if (!(data0 === "context" || data0 === "added" || data0 === "removed")) {
						validate66.errors = [
							{
								instancePath: instancePath + "/kind",
								schemaPath: "#/properties/kind/enum",
								keyword: "enum",
								params: { allowedValues: schema156.properties.kind.enum },
								message: "must be equal to one of the allowed values",
							},
						];
						return false;
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.text !== undefined) {
						let data1 = data.text;
						const _errs3 = errors;
						const _errs4 = errors;
						if (errors === _errs4) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									validate66.errors = [
										{
											instancePath: instancePath + "/text",
											schemaPath: "common.schema.json#/$defs/Text/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										},
									];
									return false;
								}
							} else {
								validate66.errors = [
									{
										instancePath: instancePath + "/text",
										schemaPath: "common.schema.json#/$defs/Text/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									},
								];
								return false;
							}
						}
						var valid0 = _errs3 === errors;
					} else {
						var valid0 = true;
					}
				}
			}
		} else {
			validate66.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate66.errors = vErrors;
	return errors === 0;
}
validate66.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{ props: Object.assign(Object.create(emptyObj0), { kind: true, text: true }) },
);
function validate65(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate65.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.oldStart === undefined && (missing0 = "oldStart")) ||
				(data.newStart === undefined && (missing0 = "newStart")) ||
				(data.lines === undefined && (missing0 = "lines"))
			) {
				validate65.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.oldStart !== undefined) {
					let data0 = data.oldStart;
					const _errs1 = errors;
					if (!(typeof data0 == "number" && !(data0 % 1) && !isNaN(data0) && isFinite(data0))) {
						validate65.errors = [
							{
								instancePath: instancePath + "/oldStart",
								schemaPath: "#/properties/oldStart/type",
								keyword: "type",
								params: { type: "integer" },
								message: "must be integer",
							},
						];
						return false;
					}
					if (errors === _errs1) {
						if (typeof data0 == "number" && isFinite(data0)) {
							if (data0 > 4294967295 || isNaN(data0)) {
								validate65.errors = [
									{
										instancePath: instancePath + "/oldStart",
										schemaPath: "#/properties/oldStart/maximum",
										keyword: "maximum",
										params: { comparison: "<=", limit: 4294967295 },
										message: "must be <= 4294967295",
									},
								];
								return false;
							} else {
								if (data0 < 1 || isNaN(data0)) {
									validate65.errors = [
										{
											instancePath: instancePath + "/oldStart",
											schemaPath: "#/properties/oldStart/minimum",
											keyword: "minimum",
											params: { comparison: ">=", limit: 1 },
											message: "must be >= 1",
										},
									];
									return false;
								}
							}
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.newStart !== undefined) {
						let data1 = data.newStart;
						const _errs3 = errors;
						if (!(typeof data1 == "number" && !(data1 % 1) && !isNaN(data1) && isFinite(data1))) {
							validate65.errors = [
								{
									instancePath: instancePath + "/newStart",
									schemaPath: "#/properties/newStart/type",
									keyword: "type",
									params: { type: "integer" },
									message: "must be integer",
								},
							];
							return false;
						}
						if (errors === _errs3) {
							if (typeof data1 == "number" && isFinite(data1)) {
								if (data1 > 4294967295 || isNaN(data1)) {
									validate65.errors = [
										{
											instancePath: instancePath + "/newStart",
											schemaPath: "#/properties/newStart/maximum",
											keyword: "maximum",
											params: { comparison: "<=", limit: 4294967295 },
											message: "must be <= 4294967295",
										},
									];
									return false;
								} else {
									if (data1 < 1 || isNaN(data1)) {
										validate65.errors = [
											{
												instancePath: instancePath + "/newStart",
												schemaPath: "#/properties/newStart/minimum",
												keyword: "minimum",
												params: { comparison: ">=", limit: 1 },
												message: "must be >= 1",
											},
										];
										return false;
									}
								}
							}
						}
						var valid0 = _errs3 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.lines !== undefined) {
							let data2 = data.lines;
							const _errs5 = errors;
							if (errors === _errs5) {
								if (Array.isArray(data2)) {
									var valid1 = true;
									const len0 = data2.length;
									for (let i0 = 0; i0 < len0; i0++) {
										const _errs7 = errors;
										if (
											!validate66(data2[i0], {
												instancePath: instancePath + "/lines/" + i0,
												parentData: data2,
												parentDataProperty: i0,
												rootData,
												dynamicAnchors,
											})
										) {
											vErrors =
												vErrors === null ? validate66.errors : vErrors.concat(validate66.errors);
											errors = vErrors.length;
										}
										var valid1 = _errs7 === errors;
										if (!valid1) {
											break;
										}
									}
								} else {
									validate65.errors = [
										{
											instancePath: instancePath + "/lines",
											schemaPath: "#/properties/lines/type",
											keyword: "type",
											params: { type: "array" },
											message: "must be array",
										},
									];
									return false;
								}
							}
							var valid0 = _errs5 === errors;
						} else {
							var valid0 = true;
						}
					}
				}
			}
		} else {
			validate65.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate65.errors = vErrors;
	return errors === 0;
}
validate65.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{
		props: Object.assign(Object.create(emptyObj0), { oldStart: true, newStart: true, lines: true }),
	},
);
function validate64(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	/*# sourceURL="file-patch.schema.json" */ let vErrors = null;
	let errors = 0;
	const evaluated0 = validate64.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.comparisonId === undefined && (missing0 = "comparisonId")) ||
				(data.fileId === undefined && (missing0 = "fileId")) ||
				(data.patchDigest === undefined && (missing0 = "patchDigest")) ||
				(data.content === undefined && (missing0 = "content"))
			) {
				validate64.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.comparisonId !== undefined) {
					let data0 = data.comparisonId;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate64.errors = [
									{
										instancePath: instancePath + "/comparisonId",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate64.errors = [
								{
									instancePath: instancePath + "/comparisonId",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.fileId !== undefined) {
						let data1 = data.fileId;
						const _errs4 = errors;
						const _errs5 = errors;
						if (errors === _errs5) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									validate64.errors = [
										{
											instancePath: instancePath + "/fileId",
											schemaPath: "common.schema.json#/$defs/Id/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										},
									];
									return false;
								}
							} else {
								validate64.errors = [
									{
										instancePath: instancePath + "/fileId",
										schemaPath: "common.schema.json#/$defs/Id/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									},
								];
								return false;
							}
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.patchDigest !== undefined) {
							let data2 = data.patchDigest;
							const _errs7 = errors;
							const _errs8 = errors;
							if (errors === _errs8) {
								if (typeof data2 === "string") {
									if (!pattern9.test(data2)) {
										validate64.errors = [
											{
												instancePath: instancePath + "/patchDigest",
												schemaPath: "common.schema.json#/$defs/Digest/pattern",
												keyword: "pattern",
												params: { pattern: "^sha256:[0-9a-f]{64}$" },
												message: 'must match pattern "' + "^sha256:[0-9a-f]{64}$" + '"',
											},
										];
										return false;
									}
								} else {
									validate64.errors = [
										{
											instancePath: instancePath + "/patchDigest",
											schemaPath: "common.schema.json#/$defs/Digest/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										},
									];
									return false;
								}
							}
							var valid0 = _errs7 === errors;
						} else {
							var valid0 = true;
						}
						if (valid0) {
							if (data.content !== undefined) {
								let data3 = data.content;
								const _errs10 = errors;
								const _errs11 = errors;
								let valid4 = false;
								let passing0 = null;
								const _errs12 = errors;
								if (errors === _errs12) {
									if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
										let missing1;
										if (
											(data3.kind === undefined && (missing1 = "kind")) ||
											(data3.hunks === undefined && (missing1 = "hunks"))
										) {
											const err0 = {
												instancePath: instancePath + "/content",
												schemaPath: "#/properties/content/oneOf/0/required",
												keyword: "required",
												params: { missingProperty: missing1 },
												message: "must have required property '" + missing1 + "'",
											};
											if (vErrors === null) {
												vErrors = [err0];
											} else {
												vErrors.push(err0);
											}
											errors++;
										} else {
											if (data3.kind !== undefined) {
												const _errs14 = errors;
												if ("hunks" !== data3.kind) {
													const err1 = {
														instancePath: instancePath + "/content/kind",
														schemaPath: "#/properties/content/oneOf/0/properties/kind/const",
														keyword: "const",
														params: { allowedValue: "hunks" },
														message: "must be equal to constant",
													};
													if (vErrors === null) {
														vErrors = [err1];
													} else {
														vErrors.push(err1);
													}
													errors++;
												}
												var valid5 = _errs14 === errors;
											} else {
												var valid5 = true;
											}
											if (valid5) {
												if (data3.hunks !== undefined) {
													let data5 = data3.hunks;
													const _errs15 = errors;
													if (errors === _errs15) {
														if (Array.isArray(data5)) {
															var valid6 = true;
															const len0 = data5.length;
															for (let i0 = 0; i0 < len0; i0++) {
																const _errs17 = errors;
																if (
																	!validate65(data5[i0], {
																		instancePath: instancePath + "/content/hunks/" + i0,
																		parentData: data5,
																		parentDataProperty: i0,
																		rootData,
																		dynamicAnchors,
																	})
																) {
																	vErrors =
																		vErrors === null
																			? validate65.errors
																			: vErrors.concat(validate65.errors);
																	errors = vErrors.length;
																}
																var valid6 = _errs17 === errors;
																if (!valid6) {
																	break;
																}
															}
														} else {
															const err2 = {
																instancePath: instancePath + "/content/hunks",
																schemaPath: "#/properties/content/oneOf/0/properties/hunks/type",
																keyword: "type",
																params: { type: "array" },
																message: "must be array",
															};
															if (vErrors === null) {
																vErrors = [err2];
															} else {
																vErrors.push(err2);
															}
															errors++;
														}
													}
													var valid5 = _errs15 === errors;
												} else {
													var valid5 = true;
												}
											}
										}
									} else {
										const err3 = {
											instancePath: instancePath + "/content",
											schemaPath: "#/properties/content/oneOf/0/type",
											keyword: "type",
											params: { type: "object" },
											message: "must be object",
										};
										if (vErrors === null) {
											vErrors = [err3];
										} else {
											vErrors.push(err3);
										}
										errors++;
									}
								}
								var _valid0 = _errs12 === errors;
								if (_valid0) {
									valid4 = true;
									passing0 = 0;
									var props0 = Object.create(emptyObj0);
									props0.kind = true;
									props0.hunks = true;
								}
								const _errs18 = errors;
								if (errors === _errs18) {
									if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
										let missing2;
										if (
											(data3.kind === undefined && (missing2 = "kind")) ||
											(data3.reason === undefined && (missing2 = "reason"))
										) {
											const err4 = {
												instancePath: instancePath + "/content",
												schemaPath: "#/properties/content/oneOf/1/required",
												keyword: "required",
												params: { missingProperty: missing2 },
												message: "must have required property '" + missing2 + "'",
											};
											if (vErrors === null) {
												vErrors = [err4];
											} else {
												vErrors.push(err4);
											}
											errors++;
										} else {
											if (data3.kind !== undefined) {
												const _errs20 = errors;
												if ("unavailable" !== data3.kind) {
													const err5 = {
														instancePath: instancePath + "/content/kind",
														schemaPath: "#/properties/content/oneOf/1/properties/kind/const",
														keyword: "const",
														params: { allowedValue: "unavailable" },
														message: "must be equal to constant",
													};
													if (vErrors === null) {
														vErrors = [err5];
													} else {
														vErrors.push(err5);
													}
													errors++;
												}
												var valid7 = _errs20 === errors;
											} else {
												var valid7 = true;
											}
											if (valid7) {
												if (data3.reason !== undefined) {
													let data8 = data3.reason;
													const _errs21 = errors;
													if (typeof data8 !== "string") {
														const err6 = {
															instancePath: instancePath + "/content/reason",
															schemaPath: "#/properties/content/oneOf/1/properties/reason/type",
															keyword: "type",
															params: { type: "string" },
															message: "must be string",
														};
														if (vErrors === null) {
															vErrors = [err6];
														} else {
															vErrors.push(err6);
														}
														errors++;
													}
													if (!(
														data8 === "truncated" ||
														data8 === "binary" ||
														data8 === "inaccessible"
													)) {
														const err7 = {
															instancePath: instancePath + "/content/reason",
															schemaPath: "#/properties/content/oneOf/1/properties/reason/enum",
															keyword: "enum",
															params: {
																allowedValues:
																	schema151.properties.content.oneOf[1].properties.reason.enum,
															},
															message: "must be equal to one of the allowed values",
														};
														if (vErrors === null) {
															vErrors = [err7];
														} else {
															vErrors.push(err7);
														}
														errors++;
													}
													var valid7 = _errs21 === errors;
												} else {
													var valid7 = true;
												}
											}
										}
									} else {
										const err8 = {
											instancePath: instancePath + "/content",
											schemaPath: "#/properties/content/oneOf/1/type",
											keyword: "type",
											params: { type: "object" },
											message: "must be object",
										};
										if (vErrors === null) {
											vErrors = [err8];
										} else {
											vErrors.push(err8);
										}
										errors++;
									}
								}
								var _valid0 = _errs18 === errors;
								if (_valid0 && valid4) {
									valid4 = false;
									passing0 = [passing0, 1];
								} else {
									if (_valid0) {
										valid4 = true;
										passing0 = 1;
										if (props0 !== true) {
											props0 = props0 || Object.create(emptyObj0);
											props0.kind = true;
											props0.reason = true;
										}
									}
								}
								if (!valid4) {
									const err9 = {
										instancePath: instancePath + "/content",
										schemaPath: "#/properties/content/oneOf",
										keyword: "oneOf",
										params: { passingSchemas: passing0 },
										message: "must match exactly one schema in oneOf",
									};
									if (vErrors === null) {
										vErrors = [err9];
									} else {
										vErrors.push(err9);
									}
									errors++;
									validate64.errors = vErrors;
									return false;
								} else {
									errors = _errs11;
									if (vErrors !== null) {
										if (_errs11) {
											vErrors.length = _errs11;
										} else {
											vErrors = null;
										}
									}
								}
								var valid0 = _errs10 === errors;
							} else {
								var valid0 = true;
							}
						}
					}
				}
			}
		} else {
			validate64.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate64.errors = vErrors;
	return errors === 0;
}
validate64.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{
		props: Object.assign(Object.create(emptyObj0), {
			comparisonId: true,
			fileId: true,
			patchDigest: true,
			content: true,
		}),
	},
);
export const pattern = validate69;
const schema158 = {
	$schema: "https://json-schema.org/draft/2020-12/schema",
	$id: "pattern.schema.json",
	title: "Pattern",
	type: "object",
	required: [
		"id",
		"ruleId",
		"ruleVersion",
		"comparisonId",
		"manifestDigest",
		"candidates",
		"matches",
		"exceptions",
	],
	properties: {
		id: { $ref: "common.schema.json#/$defs/Id" },
		ruleId: { $ref: "common.schema.json#/$defs/Id" },
		ruleVersion: { $ref: "common.schema.json#/$defs/Text" },
		comparisonId: { $ref: "common.schema.json#/$defs/Id" },
		manifestDigest: { $ref: "common.schema.json#/$defs/Digest" },
		candidates: {
			description:
				"The file IDs the rule was tried on. With manifestDigest, the immutable candidate manifest.",
			type: "array",
			items: { $ref: "common.schema.json#/$defs/Id" },
		},
		matches: {
			type: "array",
			items: {
				title: "PatternMatch",
				type: "object",
				required: ["fileId", "occurrences"],
				properties: {
					fileId: { $ref: "common.schema.json#/$defs/Id" },
					occurrences: {
						description: "How many times the rule applies in the file.",
						type: "integer",
						minimum: 1,
						maximum: 4294967295,
						format: "uint32",
					},
				},
			},
		},
		exceptions: {
			description: "Candidates that stay out of the group.",
			type: "array",
			items: {
				title: "PatternException",
				type: "object",
				required: ["fileId", "reason"],
				properties: {
					fileId: { $ref: "common.schema.json#/$defs/Id" },
					reason: { $ref: "common.schema.json#/$defs/Text" },
				},
			},
		},
		transformation: {
			description: "Left out when the rule has no such form, or when the text may not be shown.",
			$ref: "#/$defs/PatternTransformation",
		},
	},
	$defs: {
		LinePart: {
			title: "LinePart",
			description: "A piece of a line: a fixed text, or a place whose text varies.",
			oneOf: [
				{
					title: "TextPart",
					type: "object",
					required: ["text"],
					properties: { text: { type: "string" } },
				},
				{
					title: "ValuePart",
					type: "object",
					required: ["value"],
					properties: {
						value: {
							description:
								"Which varying text it is: one run of letters or of digits. The same number is the same text in the whole edit.",
							type: "integer",
							minimum: 0,
							maximum: 4294967295,
							format: "uint32",
						},
					},
				},
			],
		},
		PatternTransformation: {
			title: "PatternTransformation",
			description:
				"The edit a rule makes, as it was read from the comparison. It quotes the files' text.",
			oneOf: [
				{
					title: "ReplaceTextTransformation",
					description: "Every whole occurrence of one text in a line becomes another.",
					type: "object",
					required: ["kind", "from", "to"],
					properties: {
						kind: { const: "replace-text" },
						from: { $ref: "common.schema.json#/$defs/Text" },
						to: { description: "Empty when the edit deletes the text.", type: "string" },
					},
				},
				{
					title: "InsertLinesTransformation",
					description: "The same lines go in after each line of one form.",
					type: "object",
					required: ["kind", "after", "lines"],
					properties: {
						kind: { const: "insert-lines" },
						after: {
							description: "The form of the line that the new ones go after.",
							$ref: "#/$defs/LineForm",
						},
						lines: {
							description: "The new lines, in order.",
							type: "array",
							items: { $ref: "#/$defs/LineForm" },
						},
					},
				},
			],
		},
		LineForm: {
			title: "LineForm",
			description: "A line in parts, without its line break. A blank line has none.",
			type: "array",
			items: { $ref: "#/$defs/LinePart" },
		},
	},
};
const schema168 = {
	title: "PatternTransformation",
	description:
		"The edit a rule makes, as it was read from the comparison. It quotes the files' text.",
	oneOf: [
		{
			title: "ReplaceTextTransformation",
			description: "Every whole occurrence of one text in a line becomes another.",
			type: "object",
			required: ["kind", "from", "to"],
			properties: {
				kind: { const: "replace-text" },
				from: { $ref: "common.schema.json#/$defs/Text" },
				to: { description: "Empty when the edit deletes the text.", type: "string" },
			},
		},
		{
			title: "InsertLinesTransformation",
			description: "The same lines go in after each line of one form.",
			type: "object",
			required: ["kind", "after", "lines"],
			properties: {
				kind: { const: "insert-lines" },
				after: {
					description: "The form of the line that the new ones go after.",
					$ref: "#/$defs/LineForm",
				},
				lines: {
					description: "The new lines, in order.",
					type: "array",
					items: { $ref: "#/$defs/LineForm" },
				},
			},
		},
	],
};
const schema170 = {
	title: "LineForm",
	description: "A line in parts, without its line break. A blank line has none.",
	type: "array",
	items: { $ref: "#/$defs/LinePart" },
};
const schema171 = {
	title: "LinePart",
	description: "A piece of a line: a fixed text, or a place whose text varies.",
	oneOf: [
		{
			title: "TextPart",
			type: "object",
			required: ["text"],
			properties: { text: { type: "string" } },
		},
		{
			title: "ValuePart",
			type: "object",
			required: ["value"],
			properties: {
				value: {
					description:
						"Which varying text it is: one run of letters or of digits. The same number is the same text in the whole edit.",
					type: "integer",
					minimum: 0,
					maximum: 4294967295,
					format: "uint32",
				},
			},
		},
	],
};
function validate71(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate71.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (Array.isArray(data)) {
			var valid0 = true;
			const len0 = data.length;
			for (let i0 = 0; i0 < len0; i0++) {
				let data0 = data[i0];
				const _errs1 = errors;
				const _errs3 = errors;
				let valid2 = false;
				let passing0 = null;
				const _errs4 = errors;
				if (errors === _errs4) {
					if (data0 && typeof data0 == "object" && !Array.isArray(data0)) {
						let missing0;
						if (data0.text === undefined && (missing0 = "text")) {
							const err0 = {
								instancePath: instancePath + "/" + i0,
								schemaPath: "#/$defs/LinePart/oneOf/0/required",
								keyword: "required",
								params: { missingProperty: missing0 },
								message: "must have required property '" + missing0 + "'",
							};
							if (vErrors === null) {
								vErrors = [err0];
							} else {
								vErrors.push(err0);
							}
							errors++;
						} else {
							if (data0.text !== undefined) {
								if (typeof data0.text !== "string") {
									const err1 = {
										instancePath: instancePath + "/" + i0 + "/text",
										schemaPath: "#/$defs/LinePart/oneOf/0/properties/text/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									};
									if (vErrors === null) {
										vErrors = [err1];
									} else {
										vErrors.push(err1);
									}
									errors++;
								}
							}
						}
					} else {
						const err2 = {
							instancePath: instancePath + "/" + i0,
							schemaPath: "#/$defs/LinePart/oneOf/0/type",
							keyword: "type",
							params: { type: "object" },
							message: "must be object",
						};
						if (vErrors === null) {
							vErrors = [err2];
						} else {
							vErrors.push(err2);
						}
						errors++;
					}
				}
				var _valid0 = _errs4 === errors;
				if (_valid0) {
					valid2 = true;
					passing0 = 0;
					var props0 = Object.create(emptyObj0);
					props0.text = true;
				}
				const _errs8 = errors;
				if (errors === _errs8) {
					if (data0 && typeof data0 == "object" && !Array.isArray(data0)) {
						let missing1;
						if (data0.value === undefined && (missing1 = "value")) {
							const err3 = {
								instancePath: instancePath + "/" + i0,
								schemaPath: "#/$defs/LinePart/oneOf/1/required",
								keyword: "required",
								params: { missingProperty: missing1 },
								message: "must have required property '" + missing1 + "'",
							};
							if (vErrors === null) {
								vErrors = [err3];
							} else {
								vErrors.push(err3);
							}
							errors++;
						} else {
							if (data0.value !== undefined) {
								let data2 = data0.value;
								const _errs10 = errors;
								if (!(
									typeof data2 == "number" &&
									!(data2 % 1) &&
									!isNaN(data2) &&
									isFinite(data2)
								)) {
									const err4 = {
										instancePath: instancePath + "/" + i0 + "/value",
										schemaPath: "#/$defs/LinePart/oneOf/1/properties/value/type",
										keyword: "type",
										params: { type: "integer" },
										message: "must be integer",
									};
									if (vErrors === null) {
										vErrors = [err4];
									} else {
										vErrors.push(err4);
									}
									errors++;
								}
								if (errors === _errs10) {
									if (typeof data2 == "number" && isFinite(data2)) {
										if (data2 > 4294967295 || isNaN(data2)) {
											const err5 = {
												instancePath: instancePath + "/" + i0 + "/value",
												schemaPath: "#/$defs/LinePart/oneOf/1/properties/value/maximum",
												keyword: "maximum",
												params: { comparison: "<=", limit: 4294967295 },
												message: "must be <= 4294967295",
											};
											if (vErrors === null) {
												vErrors = [err5];
											} else {
												vErrors.push(err5);
											}
											errors++;
										} else {
											if (data2 < 0 || isNaN(data2)) {
												const err6 = {
													instancePath: instancePath + "/" + i0 + "/value",
													schemaPath: "#/$defs/LinePart/oneOf/1/properties/value/minimum",
													keyword: "minimum",
													params: { comparison: ">=", limit: 0 },
													message: "must be >= 0",
												};
												if (vErrors === null) {
													vErrors = [err6];
												} else {
													vErrors.push(err6);
												}
												errors++;
											}
										}
									}
								}
							}
						}
					} else {
						const err7 = {
							instancePath: instancePath + "/" + i0,
							schemaPath: "#/$defs/LinePart/oneOf/1/type",
							keyword: "type",
							params: { type: "object" },
							message: "must be object",
						};
						if (vErrors === null) {
							vErrors = [err7];
						} else {
							vErrors.push(err7);
						}
						errors++;
					}
				}
				var _valid0 = _errs8 === errors;
				if (_valid0 && valid2) {
					valid2 = false;
					passing0 = [passing0, 1];
				} else {
					if (_valid0) {
						valid2 = true;
						passing0 = 1;
						if (props0 !== true) {
							props0 = props0 || Object.create(emptyObj0);
							props0.value = true;
						}
					}
				}
				if (!valid2) {
					const err8 = {
						instancePath: instancePath + "/" + i0,
						schemaPath: "#/$defs/LinePart/oneOf",
						keyword: "oneOf",
						params: { passingSchemas: passing0 },
						message: "must match exactly one schema in oneOf",
					};
					if (vErrors === null) {
						vErrors = [err8];
					} else {
						vErrors.push(err8);
					}
					errors++;
					validate71.errors = vErrors;
					return false;
				} else {
					errors = _errs3;
					if (vErrors !== null) {
						if (_errs3) {
							vErrors.length = _errs3;
						} else {
							vErrors = null;
						}
					}
				}
				var valid0 = _errs1 === errors;
				if (!valid0) {
					break;
				}
			}
		} else {
			validate71.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "array" },
					message: "must be array",
				},
			];
			return false;
		}
	}
	validate71.errors = vErrors;
	return errors === 0;
}
validate71.evaluated = { items: true, dynamicProps: false, dynamicItems: false };
function validate70(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate70.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	const _errs0 = errors;
	let valid0 = false;
	let passing0 = null;
	const _errs1 = errors;
	if (errors === _errs1) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.kind === undefined && (missing0 = "kind")) ||
				(data.from === undefined && (missing0 = "from")) ||
				(data.to === undefined && (missing0 = "to"))
			) {
				const err0 = {
					instancePath,
					schemaPath: "#/oneOf/0/required",
					keyword: "required",
					params: { missingProperty: missing0 },
					message: "must have required property '" + missing0 + "'",
				};
				if (vErrors === null) {
					vErrors = [err0];
				} else {
					vErrors.push(err0);
				}
				errors++;
			} else {
				if (data.kind !== undefined) {
					const _errs3 = errors;
					if ("replace-text" !== data.kind) {
						const err1 = {
							instancePath: instancePath + "/kind",
							schemaPath: "#/oneOf/0/properties/kind/const",
							keyword: "const",
							params: { allowedValue: "replace-text" },
							message: "must be equal to constant",
						};
						if (vErrors === null) {
							vErrors = [err1];
						} else {
							vErrors.push(err1);
						}
						errors++;
					}
					var valid1 = _errs3 === errors;
				} else {
					var valid1 = true;
				}
				if (valid1) {
					if (data.from !== undefined) {
						let data1 = data.from;
						const _errs4 = errors;
						const _errs5 = errors;
						if (errors === _errs5) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									const err2 = {
										instancePath: instancePath + "/from",
										schemaPath: "common.schema.json#/$defs/Text/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									};
									if (vErrors === null) {
										vErrors = [err2];
									} else {
										vErrors.push(err2);
									}
									errors++;
								}
							} else {
								const err3 = {
									instancePath: instancePath + "/from",
									schemaPath: "common.schema.json#/$defs/Text/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								};
								if (vErrors === null) {
									vErrors = [err3];
								} else {
									vErrors.push(err3);
								}
								errors++;
							}
						}
						var valid1 = _errs4 === errors;
					} else {
						var valid1 = true;
					}
					if (valid1) {
						if (data.to !== undefined) {
							const _errs7 = errors;
							if (typeof data.to !== "string") {
								const err4 = {
									instancePath: instancePath + "/to",
									schemaPath: "#/oneOf/0/properties/to/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								};
								if (vErrors === null) {
									vErrors = [err4];
								} else {
									vErrors.push(err4);
								}
								errors++;
							}
							var valid1 = _errs7 === errors;
						} else {
							var valid1 = true;
						}
					}
				}
			}
		} else {
			const err5 = {
				instancePath,
				schemaPath: "#/oneOf/0/type",
				keyword: "type",
				params: { type: "object" },
				message: "must be object",
			};
			if (vErrors === null) {
				vErrors = [err5];
			} else {
				vErrors.push(err5);
			}
			errors++;
		}
	}
	var _valid0 = _errs1 === errors;
	if (_valid0) {
		valid0 = true;
		passing0 = 0;
		var props0 = Object.create(emptyObj0);
		props0.kind = true;
		props0.from = true;
		props0.to = true;
	}
	const _errs9 = errors;
	if (errors === _errs9) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing1;
			if (
				(data.kind === undefined && (missing1 = "kind")) ||
				(data.after === undefined && (missing1 = "after")) ||
				(data.lines === undefined && (missing1 = "lines"))
			) {
				const err6 = {
					instancePath,
					schemaPath: "#/oneOf/1/required",
					keyword: "required",
					params: { missingProperty: missing1 },
					message: "must have required property '" + missing1 + "'",
				};
				if (vErrors === null) {
					vErrors = [err6];
				} else {
					vErrors.push(err6);
				}
				errors++;
			} else {
				if (data.kind !== undefined) {
					const _errs11 = errors;
					if ("insert-lines" !== data.kind) {
						const err7 = {
							instancePath: instancePath + "/kind",
							schemaPath: "#/oneOf/1/properties/kind/const",
							keyword: "const",
							params: { allowedValue: "insert-lines" },
							message: "must be equal to constant",
						};
						if (vErrors === null) {
							vErrors = [err7];
						} else {
							vErrors.push(err7);
						}
						errors++;
					}
					var valid3 = _errs11 === errors;
				} else {
					var valid3 = true;
				}
				if (valid3) {
					if (data.after !== undefined) {
						const _errs12 = errors;
						if (
							!validate71(data.after, {
								instancePath: instancePath + "/after",
								parentData: data,
								parentDataProperty: "after",
								rootData,
								dynamicAnchors,
							})
						) {
							vErrors = vErrors === null ? validate71.errors : vErrors.concat(validate71.errors);
							errors = vErrors.length;
						}
						var valid3 = _errs12 === errors;
					} else {
						var valid3 = true;
					}
					if (valid3) {
						if (data.lines !== undefined) {
							let data5 = data.lines;
							const _errs13 = errors;
							if (errors === _errs13) {
								if (Array.isArray(data5)) {
									var valid4 = true;
									const len0 = data5.length;
									for (let i0 = 0; i0 < len0; i0++) {
										const _errs15 = errors;
										if (
											!validate71(data5[i0], {
												instancePath: instancePath + "/lines/" + i0,
												parentData: data5,
												parentDataProperty: i0,
												rootData,
												dynamicAnchors,
											})
										) {
											vErrors =
												vErrors === null ? validate71.errors : vErrors.concat(validate71.errors);
											errors = vErrors.length;
										}
										var valid4 = _errs15 === errors;
										if (!valid4) {
											break;
										}
									}
								} else {
									const err8 = {
										instancePath: instancePath + "/lines",
										schemaPath: "#/oneOf/1/properties/lines/type",
										keyword: "type",
										params: { type: "array" },
										message: "must be array",
									};
									if (vErrors === null) {
										vErrors = [err8];
									} else {
										vErrors.push(err8);
									}
									errors++;
								}
							}
							var valid3 = _errs13 === errors;
						} else {
							var valid3 = true;
						}
					}
				}
			}
		} else {
			const err9 = {
				instancePath,
				schemaPath: "#/oneOf/1/type",
				keyword: "type",
				params: { type: "object" },
				message: "must be object",
			};
			if (vErrors === null) {
				vErrors = [err9];
			} else {
				vErrors.push(err9);
			}
			errors++;
		}
	}
	var _valid0 = _errs9 === errors;
	if (_valid0 && valid0) {
		valid0 = false;
		passing0 = [passing0, 1];
	} else {
		if (_valid0) {
			valid0 = true;
			passing0 = 1;
			if (props0 !== true) {
				props0 = props0 || Object.create(emptyObj0);
				props0.kind = true;
				props0.after = true;
				props0.lines = true;
			}
		}
	}
	if (!valid0) {
		const err10 = {
			instancePath,
			schemaPath: "#/oneOf",
			keyword: "oneOf",
			params: { passingSchemas: passing0 },
			message: "must match exactly one schema in oneOf",
		};
		if (vErrors === null) {
			vErrors = [err10];
		} else {
			vErrors.push(err10);
		}
		errors++;
		validate70.errors = vErrors;
		return false;
	} else {
		errors = _errs0;
		if (vErrors !== null) {
			if (_errs0) {
				vErrors.length = _errs0;
			} else {
				vErrors = null;
			}
		}
	}
	validate70.errors = vErrors;
	evaluated0.props = props0;
	return errors === 0;
}
validate70.evaluated = { dynamicProps: true, dynamicItems: false };
function validate69(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	/*# sourceURL="pattern.schema.json" */ let vErrors = null;
	let errors = 0;
	const evaluated0 = validate69.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.id === undefined && (missing0 = "id")) ||
				(data.ruleId === undefined && (missing0 = "ruleId")) ||
				(data.ruleVersion === undefined && (missing0 = "ruleVersion")) ||
				(data.comparisonId === undefined && (missing0 = "comparisonId")) ||
				(data.manifestDigest === undefined && (missing0 = "manifestDigest")) ||
				(data.candidates === undefined && (missing0 = "candidates")) ||
				(data.matches === undefined && (missing0 = "matches")) ||
				(data.exceptions === undefined && (missing0 = "exceptions"))
			) {
				validate69.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.id !== undefined) {
					let data0 = data.id;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate69.errors = [
									{
										instancePath: instancePath + "/id",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate69.errors = [
								{
									instancePath: instancePath + "/id",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.ruleId !== undefined) {
						let data1 = data.ruleId;
						const _errs4 = errors;
						const _errs5 = errors;
						if (errors === _errs5) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									validate69.errors = [
										{
											instancePath: instancePath + "/ruleId",
											schemaPath: "common.schema.json#/$defs/Id/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										},
									];
									return false;
								}
							} else {
								validate69.errors = [
									{
										instancePath: instancePath + "/ruleId",
										schemaPath: "common.schema.json#/$defs/Id/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									},
								];
								return false;
							}
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.ruleVersion !== undefined) {
							let data2 = data.ruleVersion;
							const _errs7 = errors;
							const _errs8 = errors;
							if (errors === _errs8) {
								if (typeof data2 === "string") {
									if (func1(data2) < 1) {
										validate69.errors = [
											{
												instancePath: instancePath + "/ruleVersion",
												schemaPath: "common.schema.json#/$defs/Text/minLength",
												keyword: "minLength",
												params: { limit: 1 },
												message: "must NOT have fewer than 1 characters",
											},
										];
										return false;
									}
								} else {
									validate69.errors = [
										{
											instancePath: instancePath + "/ruleVersion",
											schemaPath: "common.schema.json#/$defs/Text/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										},
									];
									return false;
								}
							}
							var valid0 = _errs7 === errors;
						} else {
							var valid0 = true;
						}
						if (valid0) {
							if (data.comparisonId !== undefined) {
								let data3 = data.comparisonId;
								const _errs10 = errors;
								const _errs11 = errors;
								if (errors === _errs11) {
									if (typeof data3 === "string") {
										if (func1(data3) < 1) {
											validate69.errors = [
												{
													instancePath: instancePath + "/comparisonId",
													schemaPath: "common.schema.json#/$defs/Id/minLength",
													keyword: "minLength",
													params: { limit: 1 },
													message: "must NOT have fewer than 1 characters",
												},
											];
											return false;
										}
									} else {
										validate69.errors = [
											{
												instancePath: instancePath + "/comparisonId",
												schemaPath: "common.schema.json#/$defs/Id/type",
												keyword: "type",
												params: { type: "string" },
												message: "must be string",
											},
										];
										return false;
									}
								}
								var valid0 = _errs10 === errors;
							} else {
								var valid0 = true;
							}
							if (valid0) {
								if (data.manifestDigest !== undefined) {
									let data4 = data.manifestDigest;
									const _errs13 = errors;
									const _errs14 = errors;
									if (errors === _errs14) {
										if (typeof data4 === "string") {
											if (!pattern9.test(data4)) {
												validate69.errors = [
													{
														instancePath: instancePath + "/manifestDigest",
														schemaPath: "common.schema.json#/$defs/Digest/pattern",
														keyword: "pattern",
														params: { pattern: "^sha256:[0-9a-f]{64}$" },
														message: 'must match pattern "' + "^sha256:[0-9a-f]{64}$" + '"',
													},
												];
												return false;
											}
										} else {
											validate69.errors = [
												{
													instancePath: instancePath + "/manifestDigest",
													schemaPath: "common.schema.json#/$defs/Digest/type",
													keyword: "type",
													params: { type: "string" },
													message: "must be string",
												},
											];
											return false;
										}
									}
									var valid0 = _errs13 === errors;
								} else {
									var valid0 = true;
								}
								if (valid0) {
									if (data.candidates !== undefined) {
										let data5 = data.candidates;
										const _errs16 = errors;
										if (errors === _errs16) {
											if (Array.isArray(data5)) {
												var valid6 = true;
												const len0 = data5.length;
												for (let i0 = 0; i0 < len0; i0++) {
													let data6 = data5[i0];
													const _errs18 = errors;
													const _errs19 = errors;
													if (errors === _errs19) {
														if (typeof data6 === "string") {
															if (func1(data6) < 1) {
																validate69.errors = [
																	{
																		instancePath: instancePath + "/candidates/" + i0,
																		schemaPath: "common.schema.json#/$defs/Id/minLength",
																		keyword: "minLength",
																		params: { limit: 1 },
																		message: "must NOT have fewer than 1 characters",
																	},
																];
																return false;
															}
														} else {
															validate69.errors = [
																{
																	instancePath: instancePath + "/candidates/" + i0,
																	schemaPath: "common.schema.json#/$defs/Id/type",
																	keyword: "type",
																	params: { type: "string" },
																	message: "must be string",
																},
															];
															return false;
														}
													}
													var valid6 = _errs18 === errors;
													if (!valid6) {
														break;
													}
												}
											} else {
												validate69.errors = [
													{
														instancePath: instancePath + "/candidates",
														schemaPath: "#/properties/candidates/type",
														keyword: "type",
														params: { type: "array" },
														message: "must be array",
													},
												];
												return false;
											}
										}
										var valid0 = _errs16 === errors;
									} else {
										var valid0 = true;
									}
									if (valid0) {
										if (data.matches !== undefined) {
											let data7 = data.matches;
											const _errs21 = errors;
											if (errors === _errs21) {
												if (Array.isArray(data7)) {
													var valid8 = true;
													const len1 = data7.length;
													for (let i1 = 0; i1 < len1; i1++) {
														let data8 = data7[i1];
														const _errs23 = errors;
														if (errors === _errs23) {
															if (data8 && typeof data8 == "object" && !Array.isArray(data8)) {
																let missing1;
																if (
																	(data8.fileId === undefined && (missing1 = "fileId")) ||
																	(data8.occurrences === undefined && (missing1 = "occurrences"))
																) {
																	validate69.errors = [
																		{
																			instancePath: instancePath + "/matches/" + i1,
																			schemaPath: "#/properties/matches/items/required",
																			keyword: "required",
																			params: { missingProperty: missing1 },
																			message: "must have required property '" + missing1 + "'",
																		},
																	];
																	return false;
																} else {
																	if (data8.fileId !== undefined) {
																		let data9 = data8.fileId;
																		const _errs25 = errors;
																		const _errs26 = errors;
																		if (errors === _errs26) {
																			if (typeof data9 === "string") {
																				if (func1(data9) < 1) {
																					validate69.errors = [
																						{
																							instancePath:
																								instancePath + "/matches/" + i1 + "/fileId",
																							schemaPath: "common.schema.json#/$defs/Id/minLength",
																							keyword: "minLength",
																							params: { limit: 1 },
																							message: "must NOT have fewer than 1 characters",
																						},
																					];
																					return false;
																				}
																			} else {
																				validate69.errors = [
																					{
																						instancePath:
																							instancePath + "/matches/" + i1 + "/fileId",
																						schemaPath: "common.schema.json#/$defs/Id/type",
																						keyword: "type",
																						params: { type: "string" },
																						message: "must be string",
																					},
																				];
																				return false;
																			}
																		}
																		var valid9 = _errs25 === errors;
																	} else {
																		var valid9 = true;
																	}
																	if (valid9) {
																		if (data8.occurrences !== undefined) {
																			let data10 = data8.occurrences;
																			const _errs28 = errors;
																			if (!(
																				typeof data10 == "number" &&
																				!(data10 % 1) &&
																				!isNaN(data10) &&
																				isFinite(data10)
																			)) {
																				validate69.errors = [
																					{
																						instancePath:
																							instancePath + "/matches/" + i1 + "/occurrences",
																						schemaPath:
																							"#/properties/matches/items/properties/occurrences/type",
																						keyword: "type",
																						params: { type: "integer" },
																						message: "must be integer",
																					},
																				];
																				return false;
																			}
																			if (errors === _errs28) {
																				if (typeof data10 == "number" && isFinite(data10)) {
																					if (data10 > 4294967295 || isNaN(data10)) {
																						validate69.errors = [
																							{
																								instancePath:
																									instancePath + "/matches/" + i1 + "/occurrences",
																								schemaPath:
																									"#/properties/matches/items/properties/occurrences/maximum",
																								keyword: "maximum",
																								params: { comparison: "<=", limit: 4294967295 },
																								message: "must be <= 4294967295",
																							},
																						];
																						return false;
																					} else {
																						if (data10 < 1 || isNaN(data10)) {
																							validate69.errors = [
																								{
																									instancePath:
																										instancePath +
																										"/matches/" +
																										i1 +
																										"/occurrences",
																									schemaPath:
																										"#/properties/matches/items/properties/occurrences/minimum",
																									keyword: "minimum",
																									params: { comparison: ">=", limit: 1 },
																									message: "must be >= 1",
																								},
																							];
																							return false;
																						}
																					}
																				}
																			}
																			var valid9 = _errs28 === errors;
																		} else {
																			var valid9 = true;
																		}
																	}
																}
															} else {
																validate69.errors = [
																	{
																		instancePath: instancePath + "/matches/" + i1,
																		schemaPath: "#/properties/matches/items/type",
																		keyword: "type",
																		params: { type: "object" },
																		message: "must be object",
																	},
																];
																return false;
															}
														}
														var valid8 = _errs23 === errors;
														if (!valid8) {
															break;
														}
													}
												} else {
													validate69.errors = [
														{
															instancePath: instancePath + "/matches",
															schemaPath: "#/properties/matches/type",
															keyword: "type",
															params: { type: "array" },
															message: "must be array",
														},
													];
													return false;
												}
											}
											var valid0 = _errs21 === errors;
										} else {
											var valid0 = true;
										}
										if (valid0) {
											if (data.exceptions !== undefined) {
												let data11 = data.exceptions;
												const _errs30 = errors;
												if (errors === _errs30) {
													if (Array.isArray(data11)) {
														var valid11 = true;
														const len2 = data11.length;
														for (let i2 = 0; i2 < len2; i2++) {
															let data12 = data11[i2];
															const _errs32 = errors;
															if (errors === _errs32) {
																if (data12 && typeof data12 == "object" && !Array.isArray(data12)) {
																	let missing2;
																	if (
																		(data12.fileId === undefined && (missing2 = "fileId")) ||
																		(data12.reason === undefined && (missing2 = "reason"))
																	) {
																		validate69.errors = [
																			{
																				instancePath: instancePath + "/exceptions/" + i2,
																				schemaPath: "#/properties/exceptions/items/required",
																				keyword: "required",
																				params: { missingProperty: missing2 },
																				message: "must have required property '" + missing2 + "'",
																			},
																		];
																		return false;
																	} else {
																		if (data12.fileId !== undefined) {
																			let data13 = data12.fileId;
																			const _errs34 = errors;
																			const _errs35 = errors;
																			if (errors === _errs35) {
																				if (typeof data13 === "string") {
																					if (func1(data13) < 1) {
																						validate69.errors = [
																							{
																								instancePath:
																									instancePath + "/exceptions/" + i2 + "/fileId",
																								schemaPath:
																									"common.schema.json#/$defs/Id/minLength",
																								keyword: "minLength",
																								params: { limit: 1 },
																								message: "must NOT have fewer than 1 characters",
																							},
																						];
																						return false;
																					}
																				} else {
																					validate69.errors = [
																						{
																							instancePath:
																								instancePath + "/exceptions/" + i2 + "/fileId",
																							schemaPath: "common.schema.json#/$defs/Id/type",
																							keyword: "type",
																							params: { type: "string" },
																							message: "must be string",
																						},
																					];
																					return false;
																				}
																			}
																			var valid12 = _errs34 === errors;
																		} else {
																			var valid12 = true;
																		}
																		if (valid12) {
																			if (data12.reason !== undefined) {
																				let data14 = data12.reason;
																				const _errs37 = errors;
																				const _errs38 = errors;
																				if (errors === _errs38) {
																					if (typeof data14 === "string") {
																						if (func1(data14) < 1) {
																							validate69.errors = [
																								{
																									instancePath:
																										instancePath + "/exceptions/" + i2 + "/reason",
																									schemaPath:
																										"common.schema.json#/$defs/Text/minLength",
																									keyword: "minLength",
																									params: { limit: 1 },
																									message: "must NOT have fewer than 1 characters",
																								},
																							];
																							return false;
																						}
																					} else {
																						validate69.errors = [
																							{
																								instancePath:
																									instancePath + "/exceptions/" + i2 + "/reason",
																								schemaPath: "common.schema.json#/$defs/Text/type",
																								keyword: "type",
																								params: { type: "string" },
																								message: "must be string",
																							},
																						];
																						return false;
																					}
																				}
																				var valid12 = _errs37 === errors;
																			} else {
																				var valid12 = true;
																			}
																		}
																	}
																} else {
																	validate69.errors = [
																		{
																			instancePath: instancePath + "/exceptions/" + i2,
																			schemaPath: "#/properties/exceptions/items/type",
																			keyword: "type",
																			params: { type: "object" },
																			message: "must be object",
																		},
																	];
																	return false;
																}
															}
															var valid11 = _errs32 === errors;
															if (!valid11) {
																break;
															}
														}
													} else {
														validate69.errors = [
															{
																instancePath: instancePath + "/exceptions",
																schemaPath: "#/properties/exceptions/type",
																keyword: "type",
																params: { type: "array" },
																message: "must be array",
															},
														];
														return false;
													}
												}
												var valid0 = _errs30 === errors;
											} else {
												var valid0 = true;
											}
											if (valid0) {
												if (data.transformation !== undefined) {
													const _errs40 = errors;
													if (
														!validate70(data.transformation, {
															instancePath: instancePath + "/transformation",
															parentData: data,
															parentDataProperty: "transformation",
															rootData,
															dynamicAnchors,
														})
													) {
														vErrors =
															vErrors === null
																? validate70.errors
																: vErrors.concat(validate70.errors);
														errors = vErrors.length;
													}
													var valid0 = _errs40 === errors;
												} else {
													var valid0 = true;
												}
											}
										}
									}
								}
							}
						}
					}
				}
			}
		} else {
			validate69.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate69.errors = vErrors;
	return errors === 0;
}
validate69.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{
		props: Object.assign(Object.create(emptyObj0), {
			id: true,
			ruleId: true,
			ruleVersion: true,
			comparisonId: true,
			manifestDigest: true,
			candidates: true,
			matches: true,
			exceptions: true,
			transformation: true,
		}),
	},
);
export const pullRequest = validate75;
const schema172 = {
	$schema: "https://json-schema.org/draft/2020-12/schema",
	$id: "pull-request.schema.json",
	title: "PullRequest",
	description: "What the provider says of the pull request a review is on.",
	type: "object",
	required: ["id", "number", "title", "intent", "author", "openedAt"],
	properties: {
		id: { $ref: "common.schema.json#/$defs/Id" },
		number: { type: "integer", minimum: 1, maximum: 4294967295, format: "uint32" },
		title: { $ref: "common.schema.json#/$defs/Text" },
		intent: {
			description: "What the author says the change is for. Empty when they gave none.",
			type: "string",
		},
		author: { $ref: "common.schema.json#/$defs/Text" },
		openedAt: { $ref: "common.schema.json#/$defs/Timestamp" },
		commitsUrl: {
			description: "The provider's page of the commits. It becomes a link, so it is `https` only.",
			type: "string",
			pattern: "^https://",
		},
	},
};
const pattern30 = new RegExp("^https://", "u");
function validate75(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	/*# sourceURL="pull-request.schema.json" */ let vErrors = null;
	let errors = 0;
	const evaluated0 = validate75.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.id === undefined && (missing0 = "id")) ||
				(data.number === undefined && (missing0 = "number")) ||
				(data.title === undefined && (missing0 = "title")) ||
				(data.intent === undefined && (missing0 = "intent")) ||
				(data.author === undefined && (missing0 = "author")) ||
				(data.openedAt === undefined && (missing0 = "openedAt"))
			) {
				validate75.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.id !== undefined) {
					let data0 = data.id;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate75.errors = [
									{
										instancePath: instancePath + "/id",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate75.errors = [
								{
									instancePath: instancePath + "/id",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.number !== undefined) {
						let data1 = data.number;
						const _errs4 = errors;
						if (!(typeof data1 == "number" && !(data1 % 1) && !isNaN(data1) && isFinite(data1))) {
							validate75.errors = [
								{
									instancePath: instancePath + "/number",
									schemaPath: "#/properties/number/type",
									keyword: "type",
									params: { type: "integer" },
									message: "must be integer",
								},
							];
							return false;
						}
						if (errors === _errs4) {
							if (typeof data1 == "number" && isFinite(data1)) {
								if (data1 > 4294967295 || isNaN(data1)) {
									validate75.errors = [
										{
											instancePath: instancePath + "/number",
											schemaPath: "#/properties/number/maximum",
											keyword: "maximum",
											params: { comparison: "<=", limit: 4294967295 },
											message: "must be <= 4294967295",
										},
									];
									return false;
								} else {
									if (data1 < 1 || isNaN(data1)) {
										validate75.errors = [
											{
												instancePath: instancePath + "/number",
												schemaPath: "#/properties/number/minimum",
												keyword: "minimum",
												params: { comparison: ">=", limit: 1 },
												message: "must be >= 1",
											},
										];
										return false;
									}
								}
							}
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.title !== undefined) {
							let data2 = data.title;
							const _errs6 = errors;
							const _errs7 = errors;
							if (errors === _errs7) {
								if (typeof data2 === "string") {
									if (func1(data2) < 1) {
										validate75.errors = [
											{
												instancePath: instancePath + "/title",
												schemaPath: "common.schema.json#/$defs/Text/minLength",
												keyword: "minLength",
												params: { limit: 1 },
												message: "must NOT have fewer than 1 characters",
											},
										];
										return false;
									}
								} else {
									validate75.errors = [
										{
											instancePath: instancePath + "/title",
											schemaPath: "common.schema.json#/$defs/Text/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										},
									];
									return false;
								}
							}
							var valid0 = _errs6 === errors;
						} else {
							var valid0 = true;
						}
						if (valid0) {
							if (data.intent !== undefined) {
								const _errs9 = errors;
								if (typeof data.intent !== "string") {
									validate75.errors = [
										{
											instancePath: instancePath + "/intent",
											schemaPath: "#/properties/intent/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										},
									];
									return false;
								}
								var valid0 = _errs9 === errors;
							} else {
								var valid0 = true;
							}
							if (valid0) {
								if (data.author !== undefined) {
									let data4 = data.author;
									const _errs11 = errors;
									const _errs12 = errors;
									if (errors === _errs12) {
										if (typeof data4 === "string") {
											if (func1(data4) < 1) {
												validate75.errors = [
													{
														instancePath: instancePath + "/author",
														schemaPath: "common.schema.json#/$defs/Text/minLength",
														keyword: "minLength",
														params: { limit: 1 },
														message: "must NOT have fewer than 1 characters",
													},
												];
												return false;
											}
										} else {
											validate75.errors = [
												{
													instancePath: instancePath + "/author",
													schemaPath: "common.schema.json#/$defs/Text/type",
													keyword: "type",
													params: { type: "string" },
													message: "must be string",
												},
											];
											return false;
										}
									}
									var valid0 = _errs11 === errors;
								} else {
									var valid0 = true;
								}
								if (valid0) {
									if (data.openedAt !== undefined) {
										let data5 = data.openedAt;
										const _errs14 = errors;
										const _errs15 = errors;
										if (errors === _errs15) {
											if (typeof data5 === "string") {
												if (!pattern11.test(data5)) {
													validate75.errors = [
														{
															instancePath: instancePath + "/openedAt",
															schemaPath: "common.schema.json#/$defs/Timestamp/pattern",
															keyword: "pattern",
															params: {
																pattern:
																	"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?Z$",
															},
															message:
																'must match pattern "' +
																"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?Z$" +
																'"',
														},
													];
													return false;
												}
											} else {
												validate75.errors = [
													{
														instancePath: instancePath + "/openedAt",
														schemaPath: "common.schema.json#/$defs/Timestamp/type",
														keyword: "type",
														params: { type: "string" },
														message: "must be string",
													},
												];
												return false;
											}
										}
										var valid0 = _errs14 === errors;
									} else {
										var valid0 = true;
									}
									if (valid0) {
										if (data.commitsUrl !== undefined) {
											let data6 = data.commitsUrl;
											const _errs17 = errors;
											if (errors === _errs17) {
												if (typeof data6 === "string") {
													if (!pattern30.test(data6)) {
														validate75.errors = [
															{
																instancePath: instancePath + "/commitsUrl",
																schemaPath: "#/properties/commitsUrl/pattern",
																keyword: "pattern",
																params: { pattern: "^https://" },
																message: 'must match pattern "' + "^https://" + '"',
															},
														];
														return false;
													}
												} else {
													validate75.errors = [
														{
															instancePath: instancePath + "/commitsUrl",
															schemaPath: "#/properties/commitsUrl/type",
															keyword: "type",
															params: { type: "string" },
															message: "must be string",
														},
													];
													return false;
												}
											}
											var valid0 = _errs17 === errors;
										} else {
											var valid0 = true;
										}
									}
								}
							}
						}
					}
				}
			}
		} else {
			validate75.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate75.errors = vErrors;
	return errors === 0;
}
validate75.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{
		props: Object.assign(Object.create(emptyObj0), {
			id: true,
			number: true,
			title: true,
			intent: true,
			author: true,
			openedAt: true,
			commitsUrl: true,
		}),
	},
);
export const reviewEvent = validate76;
const schema177 = {
	$schema: "https://json-schema.org/draft/2020-12/schema",
	$id: "review-event.schema.json",
	title: "ReviewEvent",
	description:
		"One action on a review, with what the server set: its sequence, its actor, its review and comparison, and its time.",
	type: "object",
	required: [
		"sequence",
		"operationId",
		"snapshotId",
		"action",
		"actorId",
		"reviewId",
		"comparisonId",
		"at",
	],
	properties: {
		sequence: {
			description:
				"The event's place in its review, which only goes up. It's the cursor to read on from.",
			type: "integer",
			minimum: 1,
			maximum: 4294967295,
			format: "uint32",
		},
		operationId: {
			description: "One ID for each thing a reviewer does. A retry repeats it.",
			$ref: "common.schema.json#/$defs/Id",
		},
		snapshotId: {
			description: "The snapshot the reviewer had open.",
			$ref: "common.schema.json#/$defs/Id",
		},
		action: { $ref: "common.schema.json#/$defs/ReviewAction" },
		actorId: { $ref: "common.schema.json#/$defs/Id" },
		reviewId: { $ref: "common.schema.json#/$defs/Id" },
		comparisonId: { $ref: "common.schema.json#/$defs/Id" },
		at: { $ref: "common.schema.json#/$defs/Timestamp" },
	},
};
const schema180 = {
	title: "ReviewAction",
	description: "One thing a reviewer did. It never holds the mark or the state that results.",
	oneOf: [
		{
			title: "MarkFileAction",
			type: "object",
			required: ["kind", "fileId", "contextDigest"],
			properties: {
				kind: { const: "mark-file" },
				fileId: { $ref: "common.schema.json#/$defs/Id" },
				contextDigest: {
					description:
						"What the reviewer saw of the file, as a review mark's `contextDigest` says it.",
					$ref: "common.schema.json#/$defs/Digest",
				},
			},
		},
		{
			title: "UnmarkFileAction",
			type: "object",
			required: ["kind", "fileId"],
			properties: {
				kind: { const: "unmark-file" },
				fileId: { $ref: "common.schema.json#/$defs/Id" },
			},
		},
		{
			title: "MarkGroupAction",
			description:
				"Marks every file of a pattern's group that the reviewer hasn't marked. The event's operation ID is the ID of the batch.",
			type: "object",
			required: ["kind", "patternId", "manifestDigest"],
			properties: {
				kind: { const: "mark-group" },
				patternId: { $ref: "common.schema.json#/$defs/Id" },
				manifestDigest: {
					description:
						"The pattern's `manifestDigest` as the reviewer was shown it. Another one is refused.",
					$ref: "common.schema.json#/$defs/Digest",
				},
			},
		},
		{
			title: "UndoGroupAction",
			description: "Takes off the marks that a batch made and that are still its own.",
			type: "object",
			required: ["kind", "batchId"],
			properties: {
				kind: { const: "undo-group" },
				batchId: { $ref: "common.schema.json#/$defs/Id" },
			},
		},
		{
			title: "AddCommentAction",
			type: "object",
			required: ["kind", "commentId", "anchor", "body"],
			properties: {
				kind: { const: "add-comment" },
				commentId: { $ref: "common.schema.json#/$defs/Id" },
				anchor: { $ref: "anchor.schema.json" },
				body: { $ref: "common.schema.json#/$defs/Text" },
			},
		},
		{
			title: "RemoveCommentAction",
			type: "object",
			required: ["kind", "commentId"],
			properties: {
				kind: { const: "remove-comment" },
				commentId: { $ref: "common.schema.json#/$defs/Id" },
			},
		},
		{
			title: "RestoreCommentAction",
			description: "Puts back a comment that was removed.",
			type: "object",
			required: ["kind", "commentId"],
			properties: {
				kind: { const: "restore-comment" },
				commentId: { $ref: "common.schema.json#/$defs/Id" },
			},
		},
		{
			title: "ResolveFindingAction",
			description:
				"Says that the reviewer is done with a finding of the snapshot. It's their own status.",
			type: "object",
			required: ["kind", "evidenceId"],
			properties: {
				kind: { const: "resolve-finding" },
				evidenceId: { $ref: "common.schema.json#/$defs/Id" },
			},
		},
		{
			title: "ReopenFindingAction",
			description: "Opens a finding again that the reviewer resolved.",
			type: "object",
			required: ["kind", "evidenceId"],
			properties: {
				kind: { const: "reopen-finding" },
				evidenceId: { $ref: "common.schema.json#/$defs/Id" },
			},
		},
		{
			title: "DecideAction",
			type: "object",
			required: ["kind", "decision", "body"],
			properties: {
				kind: { const: "decide" },
				decision: { type: "string", enum: ["approve", "comment", "request-changes"] },
				body: { type: "string" },
			},
		},
	],
};
function validate77(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate77.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	const _errs0 = errors;
	let valid0 = false;
	let passing0 = null;
	const _errs1 = errors;
	if (errors === _errs1) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.kind === undefined && (missing0 = "kind")) ||
				(data.fileId === undefined && (missing0 = "fileId")) ||
				(data.contextDigest === undefined && (missing0 = "contextDigest"))
			) {
				const err0 = {
					instancePath,
					schemaPath: "#/oneOf/0/required",
					keyword: "required",
					params: { missingProperty: missing0 },
					message: "must have required property '" + missing0 + "'",
				};
				if (vErrors === null) {
					vErrors = [err0];
				} else {
					vErrors.push(err0);
				}
				errors++;
			} else {
				if (data.kind !== undefined) {
					const _errs3 = errors;
					if ("mark-file" !== data.kind) {
						const err1 = {
							instancePath: instancePath + "/kind",
							schemaPath: "#/oneOf/0/properties/kind/const",
							keyword: "const",
							params: { allowedValue: "mark-file" },
							message: "must be equal to constant",
						};
						if (vErrors === null) {
							vErrors = [err1];
						} else {
							vErrors.push(err1);
						}
						errors++;
					}
					var valid1 = _errs3 === errors;
				} else {
					var valid1 = true;
				}
				if (valid1) {
					if (data.fileId !== undefined) {
						let data1 = data.fileId;
						const _errs4 = errors;
						const _errs5 = errors;
						if (errors === _errs5) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									const err2 = {
										instancePath: instancePath + "/fileId",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									};
									if (vErrors === null) {
										vErrors = [err2];
									} else {
										vErrors.push(err2);
									}
									errors++;
								}
							} else {
								const err3 = {
									instancePath: instancePath + "/fileId",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								};
								if (vErrors === null) {
									vErrors = [err3];
								} else {
									vErrors.push(err3);
								}
								errors++;
							}
						}
						var valid1 = _errs4 === errors;
					} else {
						var valid1 = true;
					}
					if (valid1) {
						if (data.contextDigest !== undefined) {
							let data2 = data.contextDigest;
							const _errs7 = errors;
							const _errs8 = errors;
							if (errors === _errs8) {
								if (typeof data2 === "string") {
									if (!pattern9.test(data2)) {
										const err4 = {
											instancePath: instancePath + "/contextDigest",
											schemaPath: "common.schema.json#/$defs/Digest/pattern",
											keyword: "pattern",
											params: { pattern: "^sha256:[0-9a-f]{64}$" },
											message: 'must match pattern "' + "^sha256:[0-9a-f]{64}$" + '"',
										};
										if (vErrors === null) {
											vErrors = [err4];
										} else {
											vErrors.push(err4);
										}
										errors++;
									}
								} else {
									const err5 = {
										instancePath: instancePath + "/contextDigest",
										schemaPath: "common.schema.json#/$defs/Digest/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									};
									if (vErrors === null) {
										vErrors = [err5];
									} else {
										vErrors.push(err5);
									}
									errors++;
								}
							}
							var valid1 = _errs7 === errors;
						} else {
							var valid1 = true;
						}
					}
				}
			}
		} else {
			const err6 = {
				instancePath,
				schemaPath: "#/oneOf/0/type",
				keyword: "type",
				params: { type: "object" },
				message: "must be object",
			};
			if (vErrors === null) {
				vErrors = [err6];
			} else {
				vErrors.push(err6);
			}
			errors++;
		}
	}
	var _valid0 = _errs1 === errors;
	if (_valid0) {
		valid0 = true;
		passing0 = 0;
		var props0 = Object.create(emptyObj0);
		props0.kind = true;
		props0.fileId = true;
		props0.contextDigest = true;
	}
	const _errs10 = errors;
	if (errors === _errs10) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing1;
			if (
				(data.kind === undefined && (missing1 = "kind")) ||
				(data.fileId === undefined && (missing1 = "fileId"))
			) {
				const err7 = {
					instancePath,
					schemaPath: "#/oneOf/1/required",
					keyword: "required",
					params: { missingProperty: missing1 },
					message: "must have required property '" + missing1 + "'",
				};
				if (vErrors === null) {
					vErrors = [err7];
				} else {
					vErrors.push(err7);
				}
				errors++;
			} else {
				if (data.kind !== undefined) {
					const _errs12 = errors;
					if ("unmark-file" !== data.kind) {
						const err8 = {
							instancePath: instancePath + "/kind",
							schemaPath: "#/oneOf/1/properties/kind/const",
							keyword: "const",
							params: { allowedValue: "unmark-file" },
							message: "must be equal to constant",
						};
						if (vErrors === null) {
							vErrors = [err8];
						} else {
							vErrors.push(err8);
						}
						errors++;
					}
					var valid4 = _errs12 === errors;
				} else {
					var valid4 = true;
				}
				if (valid4) {
					if (data.fileId !== undefined) {
						let data4 = data.fileId;
						const _errs13 = errors;
						const _errs14 = errors;
						if (errors === _errs14) {
							if (typeof data4 === "string") {
								if (func1(data4) < 1) {
									const err9 = {
										instancePath: instancePath + "/fileId",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									};
									if (vErrors === null) {
										vErrors = [err9];
									} else {
										vErrors.push(err9);
									}
									errors++;
								}
							} else {
								const err10 = {
									instancePath: instancePath + "/fileId",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								};
								if (vErrors === null) {
									vErrors = [err10];
								} else {
									vErrors.push(err10);
								}
								errors++;
							}
						}
						var valid4 = _errs13 === errors;
					} else {
						var valid4 = true;
					}
				}
			}
		} else {
			const err11 = {
				instancePath,
				schemaPath: "#/oneOf/1/type",
				keyword: "type",
				params: { type: "object" },
				message: "must be object",
			};
			if (vErrors === null) {
				vErrors = [err11];
			} else {
				vErrors.push(err11);
			}
			errors++;
		}
	}
	var _valid0 = _errs10 === errors;
	if (_valid0 && valid0) {
		valid0 = false;
		passing0 = [passing0, 1];
	} else {
		if (_valid0) {
			valid0 = true;
			passing0 = 1;
			if (props0 !== true) {
				props0 = props0 || Object.create(emptyObj0);
				props0.kind = true;
				props0.fileId = true;
			}
		}
		const _errs16 = errors;
		if (errors === _errs16) {
			if (data && typeof data == "object" && !Array.isArray(data)) {
				let missing2;
				if (
					(data.kind === undefined && (missing2 = "kind")) ||
					(data.patternId === undefined && (missing2 = "patternId")) ||
					(data.manifestDigest === undefined && (missing2 = "manifestDigest"))
				) {
					const err12 = {
						instancePath,
						schemaPath: "#/oneOf/2/required",
						keyword: "required",
						params: { missingProperty: missing2 },
						message: "must have required property '" + missing2 + "'",
					};
					if (vErrors === null) {
						vErrors = [err12];
					} else {
						vErrors.push(err12);
					}
					errors++;
				} else {
					if (data.kind !== undefined) {
						const _errs18 = errors;
						if ("mark-group" !== data.kind) {
							const err13 = {
								instancePath: instancePath + "/kind",
								schemaPath: "#/oneOf/2/properties/kind/const",
								keyword: "const",
								params: { allowedValue: "mark-group" },
								message: "must be equal to constant",
							};
							if (vErrors === null) {
								vErrors = [err13];
							} else {
								vErrors.push(err13);
							}
							errors++;
						}
						var valid6 = _errs18 === errors;
					} else {
						var valid6 = true;
					}
					if (valid6) {
						if (data.patternId !== undefined) {
							let data6 = data.patternId;
							const _errs19 = errors;
							const _errs20 = errors;
							if (errors === _errs20) {
								if (typeof data6 === "string") {
									if (func1(data6) < 1) {
										const err14 = {
											instancePath: instancePath + "/patternId",
											schemaPath: "common.schema.json#/$defs/Id/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										};
										if (vErrors === null) {
											vErrors = [err14];
										} else {
											vErrors.push(err14);
										}
										errors++;
									}
								} else {
									const err15 = {
										instancePath: instancePath + "/patternId",
										schemaPath: "common.schema.json#/$defs/Id/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									};
									if (vErrors === null) {
										vErrors = [err15];
									} else {
										vErrors.push(err15);
									}
									errors++;
								}
							}
							var valid6 = _errs19 === errors;
						} else {
							var valid6 = true;
						}
						if (valid6) {
							if (data.manifestDigest !== undefined) {
								let data7 = data.manifestDigest;
								const _errs22 = errors;
								const _errs23 = errors;
								if (errors === _errs23) {
									if (typeof data7 === "string") {
										if (!pattern9.test(data7)) {
											const err16 = {
												instancePath: instancePath + "/manifestDigest",
												schemaPath: "common.schema.json#/$defs/Digest/pattern",
												keyword: "pattern",
												params: { pattern: "^sha256:[0-9a-f]{64}$" },
												message: 'must match pattern "' + "^sha256:[0-9a-f]{64}$" + '"',
											};
											if (vErrors === null) {
												vErrors = [err16];
											} else {
												vErrors.push(err16);
											}
											errors++;
										}
									} else {
										const err17 = {
											instancePath: instancePath + "/manifestDigest",
											schemaPath: "common.schema.json#/$defs/Digest/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										};
										if (vErrors === null) {
											vErrors = [err17];
										} else {
											vErrors.push(err17);
										}
										errors++;
									}
								}
								var valid6 = _errs22 === errors;
							} else {
								var valid6 = true;
							}
						}
					}
				}
			} else {
				const err18 = {
					instancePath,
					schemaPath: "#/oneOf/2/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				};
				if (vErrors === null) {
					vErrors = [err18];
				} else {
					vErrors.push(err18);
				}
				errors++;
			}
		}
		var _valid0 = _errs16 === errors;
		if (_valid0 && valid0) {
			valid0 = false;
			passing0 = [passing0, 2];
		} else {
			if (_valid0) {
				valid0 = true;
				passing0 = 2;
				if (props0 !== true) {
					props0 = props0 || Object.create(emptyObj0);
					props0.kind = true;
					props0.patternId = true;
					props0.manifestDigest = true;
				}
			}
			const _errs25 = errors;
			if (errors === _errs25) {
				if (data && typeof data == "object" && !Array.isArray(data)) {
					let missing3;
					if (
						(data.kind === undefined && (missing3 = "kind")) ||
						(data.batchId === undefined && (missing3 = "batchId"))
					) {
						const err19 = {
							instancePath,
							schemaPath: "#/oneOf/3/required",
							keyword: "required",
							params: { missingProperty: missing3 },
							message: "must have required property '" + missing3 + "'",
						};
						if (vErrors === null) {
							vErrors = [err19];
						} else {
							vErrors.push(err19);
						}
						errors++;
					} else {
						if (data.kind !== undefined) {
							const _errs27 = errors;
							if ("undo-group" !== data.kind) {
								const err20 = {
									instancePath: instancePath + "/kind",
									schemaPath: "#/oneOf/3/properties/kind/const",
									keyword: "const",
									params: { allowedValue: "undo-group" },
									message: "must be equal to constant",
								};
								if (vErrors === null) {
									vErrors = [err20];
								} else {
									vErrors.push(err20);
								}
								errors++;
							}
							var valid9 = _errs27 === errors;
						} else {
							var valid9 = true;
						}
						if (valid9) {
							if (data.batchId !== undefined) {
								let data9 = data.batchId;
								const _errs28 = errors;
								const _errs29 = errors;
								if (errors === _errs29) {
									if (typeof data9 === "string") {
										if (func1(data9) < 1) {
											const err21 = {
												instancePath: instancePath + "/batchId",
												schemaPath: "common.schema.json#/$defs/Id/minLength",
												keyword: "minLength",
												params: { limit: 1 },
												message: "must NOT have fewer than 1 characters",
											};
											if (vErrors === null) {
												vErrors = [err21];
											} else {
												vErrors.push(err21);
											}
											errors++;
										}
									} else {
										const err22 = {
											instancePath: instancePath + "/batchId",
											schemaPath: "common.schema.json#/$defs/Id/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										};
										if (vErrors === null) {
											vErrors = [err22];
										} else {
											vErrors.push(err22);
										}
										errors++;
									}
								}
								var valid9 = _errs28 === errors;
							} else {
								var valid9 = true;
							}
						}
					}
				} else {
					const err23 = {
						instancePath,
						schemaPath: "#/oneOf/3/type",
						keyword: "type",
						params: { type: "object" },
						message: "must be object",
					};
					if (vErrors === null) {
						vErrors = [err23];
					} else {
						vErrors.push(err23);
					}
					errors++;
				}
			}
			var _valid0 = _errs25 === errors;
			if (_valid0 && valid0) {
				valid0 = false;
				passing0 = [passing0, 3];
			} else {
				if (_valid0) {
					valid0 = true;
					passing0 = 3;
					if (props0 !== true) {
						props0 = props0 || Object.create(emptyObj0);
						props0.kind = true;
						props0.batchId = true;
					}
				}
				const _errs31 = errors;
				if (errors === _errs31) {
					if (data && typeof data == "object" && !Array.isArray(data)) {
						let missing4;
						if (
							(data.kind === undefined && (missing4 = "kind")) ||
							(data.commentId === undefined && (missing4 = "commentId")) ||
							(data.anchor === undefined && (missing4 = "anchor")) ||
							(data.body === undefined && (missing4 = "body"))
						) {
							const err24 = {
								instancePath,
								schemaPath: "#/oneOf/4/required",
								keyword: "required",
								params: { missingProperty: missing4 },
								message: "must have required property '" + missing4 + "'",
							};
							if (vErrors === null) {
								vErrors = [err24];
							} else {
								vErrors.push(err24);
							}
							errors++;
						} else {
							if (data.kind !== undefined) {
								const _errs33 = errors;
								if ("add-comment" !== data.kind) {
									const err25 = {
										instancePath: instancePath + "/kind",
										schemaPath: "#/oneOf/4/properties/kind/const",
										keyword: "const",
										params: { allowedValue: "add-comment" },
										message: "must be equal to constant",
									};
									if (vErrors === null) {
										vErrors = [err25];
									} else {
										vErrors.push(err25);
									}
									errors++;
								}
								var valid11 = _errs33 === errors;
							} else {
								var valid11 = true;
							}
							if (valid11) {
								if (data.commentId !== undefined) {
									let data11 = data.commentId;
									const _errs34 = errors;
									const _errs35 = errors;
									if (errors === _errs35) {
										if (typeof data11 === "string") {
											if (func1(data11) < 1) {
												const err26 = {
													instancePath: instancePath + "/commentId",
													schemaPath: "common.schema.json#/$defs/Id/minLength",
													keyword: "minLength",
													params: { limit: 1 },
													message: "must NOT have fewer than 1 characters",
												};
												if (vErrors === null) {
													vErrors = [err26];
												} else {
													vErrors.push(err26);
												}
												errors++;
											}
										} else {
											const err27 = {
												instancePath: instancePath + "/commentId",
												schemaPath: "common.schema.json#/$defs/Id/type",
												keyword: "type",
												params: { type: "string" },
												message: "must be string",
											};
											if (vErrors === null) {
												vErrors = [err27];
											} else {
												vErrors.push(err27);
											}
											errors++;
										}
									}
									var valid11 = _errs34 === errors;
								} else {
									var valid11 = true;
								}
								if (valid11) {
									if (data.anchor !== undefined) {
										const _errs37 = errors;
										if (
											!validate32(data.anchor, {
												instancePath: instancePath + "/anchor",
												parentData: data,
												parentDataProperty: "anchor",
												rootData,
												dynamicAnchors,
											})
										) {
											vErrors =
												vErrors === null ? validate32.errors : vErrors.concat(validate32.errors);
											errors = vErrors.length;
										}
										var valid11 = _errs37 === errors;
									} else {
										var valid11 = true;
									}
									if (valid11) {
										if (data.body !== undefined) {
											let data13 = data.body;
											const _errs38 = errors;
											const _errs39 = errors;
											if (errors === _errs39) {
												if (typeof data13 === "string") {
													if (func1(data13) < 1) {
														const err28 = {
															instancePath: instancePath + "/body",
															schemaPath: "common.schema.json#/$defs/Text/minLength",
															keyword: "minLength",
															params: { limit: 1 },
															message: "must NOT have fewer than 1 characters",
														};
														if (vErrors === null) {
															vErrors = [err28];
														} else {
															vErrors.push(err28);
														}
														errors++;
													}
												} else {
													const err29 = {
														instancePath: instancePath + "/body",
														schemaPath: "common.schema.json#/$defs/Text/type",
														keyword: "type",
														params: { type: "string" },
														message: "must be string",
													};
													if (vErrors === null) {
														vErrors = [err29];
													} else {
														vErrors.push(err29);
													}
													errors++;
												}
											}
											var valid11 = _errs38 === errors;
										} else {
											var valid11 = true;
										}
									}
								}
							}
						}
					} else {
						const err30 = {
							instancePath,
							schemaPath: "#/oneOf/4/type",
							keyword: "type",
							params: { type: "object" },
							message: "must be object",
						};
						if (vErrors === null) {
							vErrors = [err30];
						} else {
							vErrors.push(err30);
						}
						errors++;
					}
				}
				var _valid0 = _errs31 === errors;
				if (_valid0 && valid0) {
					valid0 = false;
					passing0 = [passing0, 4];
				} else {
					if (_valid0) {
						valid0 = true;
						passing0 = 4;
						if (props0 !== true) {
							props0 = props0 || Object.create(emptyObj0);
							props0.kind = true;
							props0.commentId = true;
							props0.anchor = true;
							props0.body = true;
						}
					}
					const _errs41 = errors;
					if (errors === _errs41) {
						if (data && typeof data == "object" && !Array.isArray(data)) {
							let missing5;
							if (
								(data.kind === undefined && (missing5 = "kind")) ||
								(data.commentId === undefined && (missing5 = "commentId"))
							) {
								const err31 = {
									instancePath,
									schemaPath: "#/oneOf/5/required",
									keyword: "required",
									params: { missingProperty: missing5 },
									message: "must have required property '" + missing5 + "'",
								};
								if (vErrors === null) {
									vErrors = [err31];
								} else {
									vErrors.push(err31);
								}
								errors++;
							} else {
								if (data.kind !== undefined) {
									const _errs43 = errors;
									if ("remove-comment" !== data.kind) {
										const err32 = {
											instancePath: instancePath + "/kind",
											schemaPath: "#/oneOf/5/properties/kind/const",
											keyword: "const",
											params: { allowedValue: "remove-comment" },
											message: "must be equal to constant",
										};
										if (vErrors === null) {
											vErrors = [err32];
										} else {
											vErrors.push(err32);
										}
										errors++;
									}
									var valid14 = _errs43 === errors;
								} else {
									var valid14 = true;
								}
								if (valid14) {
									if (data.commentId !== undefined) {
										let data15 = data.commentId;
										const _errs44 = errors;
										const _errs45 = errors;
										if (errors === _errs45) {
											if (typeof data15 === "string") {
												if (func1(data15) < 1) {
													const err33 = {
														instancePath: instancePath + "/commentId",
														schemaPath: "common.schema.json#/$defs/Id/minLength",
														keyword: "minLength",
														params: { limit: 1 },
														message: "must NOT have fewer than 1 characters",
													};
													if (vErrors === null) {
														vErrors = [err33];
													} else {
														vErrors.push(err33);
													}
													errors++;
												}
											} else {
												const err34 = {
													instancePath: instancePath + "/commentId",
													schemaPath: "common.schema.json#/$defs/Id/type",
													keyword: "type",
													params: { type: "string" },
													message: "must be string",
												};
												if (vErrors === null) {
													vErrors = [err34];
												} else {
													vErrors.push(err34);
												}
												errors++;
											}
										}
										var valid14 = _errs44 === errors;
									} else {
										var valid14 = true;
									}
								}
							}
						} else {
							const err35 = {
								instancePath,
								schemaPath: "#/oneOf/5/type",
								keyword: "type",
								params: { type: "object" },
								message: "must be object",
							};
							if (vErrors === null) {
								vErrors = [err35];
							} else {
								vErrors.push(err35);
							}
							errors++;
						}
					}
					var _valid0 = _errs41 === errors;
					if (_valid0 && valid0) {
						valid0 = false;
						passing0 = [passing0, 5];
					} else {
						if (_valid0) {
							valid0 = true;
							passing0 = 5;
							if (props0 !== true) {
								props0 = props0 || Object.create(emptyObj0);
								props0.kind = true;
								props0.commentId = true;
							}
						}
						const _errs47 = errors;
						if (errors === _errs47) {
							if (data && typeof data == "object" && !Array.isArray(data)) {
								let missing6;
								if (
									(data.kind === undefined && (missing6 = "kind")) ||
									(data.commentId === undefined && (missing6 = "commentId"))
								) {
									const err36 = {
										instancePath,
										schemaPath: "#/oneOf/6/required",
										keyword: "required",
										params: { missingProperty: missing6 },
										message: "must have required property '" + missing6 + "'",
									};
									if (vErrors === null) {
										vErrors = [err36];
									} else {
										vErrors.push(err36);
									}
									errors++;
								} else {
									if (data.kind !== undefined) {
										const _errs49 = errors;
										if ("restore-comment" !== data.kind) {
											const err37 = {
												instancePath: instancePath + "/kind",
												schemaPath: "#/oneOf/6/properties/kind/const",
												keyword: "const",
												params: { allowedValue: "restore-comment" },
												message: "must be equal to constant",
											};
											if (vErrors === null) {
												vErrors = [err37];
											} else {
												vErrors.push(err37);
											}
											errors++;
										}
										var valid16 = _errs49 === errors;
									} else {
										var valid16 = true;
									}
									if (valid16) {
										if (data.commentId !== undefined) {
											let data17 = data.commentId;
											const _errs50 = errors;
											const _errs51 = errors;
											if (errors === _errs51) {
												if (typeof data17 === "string") {
													if (func1(data17) < 1) {
														const err38 = {
															instancePath: instancePath + "/commentId",
															schemaPath: "common.schema.json#/$defs/Id/minLength",
															keyword: "minLength",
															params: { limit: 1 },
															message: "must NOT have fewer than 1 characters",
														};
														if (vErrors === null) {
															vErrors = [err38];
														} else {
															vErrors.push(err38);
														}
														errors++;
													}
												} else {
													const err39 = {
														instancePath: instancePath + "/commentId",
														schemaPath: "common.schema.json#/$defs/Id/type",
														keyword: "type",
														params: { type: "string" },
														message: "must be string",
													};
													if (vErrors === null) {
														vErrors = [err39];
													} else {
														vErrors.push(err39);
													}
													errors++;
												}
											}
											var valid16 = _errs50 === errors;
										} else {
											var valid16 = true;
										}
									}
								}
							} else {
								const err40 = {
									instancePath,
									schemaPath: "#/oneOf/6/type",
									keyword: "type",
									params: { type: "object" },
									message: "must be object",
								};
								if (vErrors === null) {
									vErrors = [err40];
								} else {
									vErrors.push(err40);
								}
								errors++;
							}
						}
						var _valid0 = _errs47 === errors;
						if (_valid0 && valid0) {
							valid0 = false;
							passing0 = [passing0, 6];
						} else {
							if (_valid0) {
								valid0 = true;
								passing0 = 6;
								if (props0 !== true) {
									props0 = props0 || Object.create(emptyObj0);
									props0.kind = true;
									props0.commentId = true;
								}
							}
							const _errs53 = errors;
							if (errors === _errs53) {
								if (data && typeof data == "object" && !Array.isArray(data)) {
									let missing7;
									if (
										(data.kind === undefined && (missing7 = "kind")) ||
										(data.evidenceId === undefined && (missing7 = "evidenceId"))
									) {
										const err41 = {
											instancePath,
											schemaPath: "#/oneOf/7/required",
											keyword: "required",
											params: { missingProperty: missing7 },
											message: "must have required property '" + missing7 + "'",
										};
										if (vErrors === null) {
											vErrors = [err41];
										} else {
											vErrors.push(err41);
										}
										errors++;
									} else {
										if (data.kind !== undefined) {
											const _errs55 = errors;
											if ("resolve-finding" !== data.kind) {
												const err42 = {
													instancePath: instancePath + "/kind",
													schemaPath: "#/oneOf/7/properties/kind/const",
													keyword: "const",
													params: { allowedValue: "resolve-finding" },
													message: "must be equal to constant",
												};
												if (vErrors === null) {
													vErrors = [err42];
												} else {
													vErrors.push(err42);
												}
												errors++;
											}
											var valid18 = _errs55 === errors;
										} else {
											var valid18 = true;
										}
										if (valid18) {
											if (data.evidenceId !== undefined) {
												let data19 = data.evidenceId;
												const _errs56 = errors;
												const _errs57 = errors;
												if (errors === _errs57) {
													if (typeof data19 === "string") {
														if (func1(data19) < 1) {
															const err43 = {
																instancePath: instancePath + "/evidenceId",
																schemaPath: "common.schema.json#/$defs/Id/minLength",
																keyword: "minLength",
																params: { limit: 1 },
																message: "must NOT have fewer than 1 characters",
															};
															if (vErrors === null) {
																vErrors = [err43];
															} else {
																vErrors.push(err43);
															}
															errors++;
														}
													} else {
														const err44 = {
															instancePath: instancePath + "/evidenceId",
															schemaPath: "common.schema.json#/$defs/Id/type",
															keyword: "type",
															params: { type: "string" },
															message: "must be string",
														};
														if (vErrors === null) {
															vErrors = [err44];
														} else {
															vErrors.push(err44);
														}
														errors++;
													}
												}
												var valid18 = _errs56 === errors;
											} else {
												var valid18 = true;
											}
										}
									}
								} else {
									const err45 = {
										instancePath,
										schemaPath: "#/oneOf/7/type",
										keyword: "type",
										params: { type: "object" },
										message: "must be object",
									};
									if (vErrors === null) {
										vErrors = [err45];
									} else {
										vErrors.push(err45);
									}
									errors++;
								}
							}
							var _valid0 = _errs53 === errors;
							if (_valid0 && valid0) {
								valid0 = false;
								passing0 = [passing0, 7];
							} else {
								if (_valid0) {
									valid0 = true;
									passing0 = 7;
									if (props0 !== true) {
										props0 = props0 || Object.create(emptyObj0);
										props0.kind = true;
										props0.evidenceId = true;
									}
								}
								const _errs59 = errors;
								if (errors === _errs59) {
									if (data && typeof data == "object" && !Array.isArray(data)) {
										let missing8;
										if (
											(data.kind === undefined && (missing8 = "kind")) ||
											(data.evidenceId === undefined && (missing8 = "evidenceId"))
										) {
											const err46 = {
												instancePath,
												schemaPath: "#/oneOf/8/required",
												keyword: "required",
												params: { missingProperty: missing8 },
												message: "must have required property '" + missing8 + "'",
											};
											if (vErrors === null) {
												vErrors = [err46];
											} else {
												vErrors.push(err46);
											}
											errors++;
										} else {
											if (data.kind !== undefined) {
												const _errs61 = errors;
												if ("reopen-finding" !== data.kind) {
													const err47 = {
														instancePath: instancePath + "/kind",
														schemaPath: "#/oneOf/8/properties/kind/const",
														keyword: "const",
														params: { allowedValue: "reopen-finding" },
														message: "must be equal to constant",
													};
													if (vErrors === null) {
														vErrors = [err47];
													} else {
														vErrors.push(err47);
													}
													errors++;
												}
												var valid20 = _errs61 === errors;
											} else {
												var valid20 = true;
											}
											if (valid20) {
												if (data.evidenceId !== undefined) {
													let data21 = data.evidenceId;
													const _errs62 = errors;
													const _errs63 = errors;
													if (errors === _errs63) {
														if (typeof data21 === "string") {
															if (func1(data21) < 1) {
																const err48 = {
																	instancePath: instancePath + "/evidenceId",
																	schemaPath: "common.schema.json#/$defs/Id/minLength",
																	keyword: "minLength",
																	params: { limit: 1 },
																	message: "must NOT have fewer than 1 characters",
																};
																if (vErrors === null) {
																	vErrors = [err48];
																} else {
																	vErrors.push(err48);
																}
																errors++;
															}
														} else {
															const err49 = {
																instancePath: instancePath + "/evidenceId",
																schemaPath: "common.schema.json#/$defs/Id/type",
																keyword: "type",
																params: { type: "string" },
																message: "must be string",
															};
															if (vErrors === null) {
																vErrors = [err49];
															} else {
																vErrors.push(err49);
															}
															errors++;
														}
													}
													var valid20 = _errs62 === errors;
												} else {
													var valid20 = true;
												}
											}
										}
									} else {
										const err50 = {
											instancePath,
											schemaPath: "#/oneOf/8/type",
											keyword: "type",
											params: { type: "object" },
											message: "must be object",
										};
										if (vErrors === null) {
											vErrors = [err50];
										} else {
											vErrors.push(err50);
										}
										errors++;
									}
								}
								var _valid0 = _errs59 === errors;
								if (_valid0 && valid0) {
									valid0 = false;
									passing0 = [passing0, 8];
								} else {
									if (_valid0) {
										valid0 = true;
										passing0 = 8;
										if (props0 !== true) {
											props0 = props0 || Object.create(emptyObj0);
											props0.kind = true;
											props0.evidenceId = true;
										}
									}
									const _errs65 = errors;
									if (errors === _errs65) {
										if (data && typeof data == "object" && !Array.isArray(data)) {
											let missing9;
											if (
												(data.kind === undefined && (missing9 = "kind")) ||
												(data.decision === undefined && (missing9 = "decision")) ||
												(data.body === undefined && (missing9 = "body"))
											) {
												const err51 = {
													instancePath,
													schemaPath: "#/oneOf/9/required",
													keyword: "required",
													params: { missingProperty: missing9 },
													message: "must have required property '" + missing9 + "'",
												};
												if (vErrors === null) {
													vErrors = [err51];
												} else {
													vErrors.push(err51);
												}
												errors++;
											} else {
												if (data.kind !== undefined) {
													const _errs67 = errors;
													if ("decide" !== data.kind) {
														const err52 = {
															instancePath: instancePath + "/kind",
															schemaPath: "#/oneOf/9/properties/kind/const",
															keyword: "const",
															params: { allowedValue: "decide" },
															message: "must be equal to constant",
														};
														if (vErrors === null) {
															vErrors = [err52];
														} else {
															vErrors.push(err52);
														}
														errors++;
													}
													var valid22 = _errs67 === errors;
												} else {
													var valid22 = true;
												}
												if (valid22) {
													if (data.decision !== undefined) {
														let data23 = data.decision;
														const _errs68 = errors;
														if (typeof data23 !== "string") {
															const err53 = {
																instancePath: instancePath + "/decision",
																schemaPath: "#/oneOf/9/properties/decision/type",
																keyword: "type",
																params: { type: "string" },
																message: "must be string",
															};
															if (vErrors === null) {
																vErrors = [err53];
															} else {
																vErrors.push(err53);
															}
															errors++;
														}
														if (!(
															data23 === "approve" ||
															data23 === "comment" ||
															data23 === "request-changes"
														)) {
															const err54 = {
																instancePath: instancePath + "/decision",
																schemaPath: "#/oneOf/9/properties/decision/enum",
																keyword: "enum",
																params: {
																	allowedValues: schema180.oneOf[9].properties.decision.enum,
																},
																message: "must be equal to one of the allowed values",
															};
															if (vErrors === null) {
																vErrors = [err54];
															} else {
																vErrors.push(err54);
															}
															errors++;
														}
														var valid22 = _errs68 === errors;
													} else {
														var valid22 = true;
													}
													if (valid22) {
														if (data.body !== undefined) {
															const _errs70 = errors;
															if (typeof data.body !== "string") {
																const err55 = {
																	instancePath: instancePath + "/body",
																	schemaPath: "#/oneOf/9/properties/body/type",
																	keyword: "type",
																	params: { type: "string" },
																	message: "must be string",
																};
																if (vErrors === null) {
																	vErrors = [err55];
																} else {
																	vErrors.push(err55);
																}
																errors++;
															}
															var valid22 = _errs70 === errors;
														} else {
															var valid22 = true;
														}
													}
												}
											}
										} else {
											const err56 = {
												instancePath,
												schemaPath: "#/oneOf/9/type",
												keyword: "type",
												params: { type: "object" },
												message: "must be object",
											};
											if (vErrors === null) {
												vErrors = [err56];
											} else {
												vErrors.push(err56);
											}
											errors++;
										}
									}
									var _valid0 = _errs65 === errors;
									if (_valid0 && valid0) {
										valid0 = false;
										passing0 = [passing0, 9];
									} else {
										if (_valid0) {
											valid0 = true;
											passing0 = 9;
											if (props0 !== true) {
												props0 = props0 || Object.create(emptyObj0);
												props0.kind = true;
												props0.decision = true;
												props0.body = true;
											}
										}
									}
								}
							}
						}
					}
				}
			}
		}
	}
	if (!valid0) {
		const err57 = {
			instancePath,
			schemaPath: "#/oneOf",
			keyword: "oneOf",
			params: { passingSchemas: passing0 },
			message: "must match exactly one schema in oneOf",
		};
		if (vErrors === null) {
			vErrors = [err57];
		} else {
			vErrors.push(err57);
		}
		errors++;
		validate77.errors = vErrors;
		return false;
	} else {
		errors = _errs0;
		if (vErrors !== null) {
			if (_errs0) {
				vErrors.length = _errs0;
			} else {
				vErrors = null;
			}
		}
	}
	validate77.errors = vErrors;
	evaluated0.props = props0;
	return errors === 0;
}
validate77.evaluated = { dynamicProps: true, dynamicItems: false };
function validate76(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	/*# sourceURL="review-event.schema.json" */ let vErrors = null;
	let errors = 0;
	const evaluated0 = validate76.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.sequence === undefined && (missing0 = "sequence")) ||
				(data.operationId === undefined && (missing0 = "operationId")) ||
				(data.snapshotId === undefined && (missing0 = "snapshotId")) ||
				(data.action === undefined && (missing0 = "action")) ||
				(data.actorId === undefined && (missing0 = "actorId")) ||
				(data.reviewId === undefined && (missing0 = "reviewId")) ||
				(data.comparisonId === undefined && (missing0 = "comparisonId")) ||
				(data.at === undefined && (missing0 = "at"))
			) {
				validate76.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.sequence !== undefined) {
					let data0 = data.sequence;
					const _errs1 = errors;
					if (!(typeof data0 == "number" && !(data0 % 1) && !isNaN(data0) && isFinite(data0))) {
						validate76.errors = [
							{
								instancePath: instancePath + "/sequence",
								schemaPath: "#/properties/sequence/type",
								keyword: "type",
								params: { type: "integer" },
								message: "must be integer",
							},
						];
						return false;
					}
					if (errors === _errs1) {
						if (typeof data0 == "number" && isFinite(data0)) {
							if (data0 > 4294967295 || isNaN(data0)) {
								validate76.errors = [
									{
										instancePath: instancePath + "/sequence",
										schemaPath: "#/properties/sequence/maximum",
										keyword: "maximum",
										params: { comparison: "<=", limit: 4294967295 },
										message: "must be <= 4294967295",
									},
								];
								return false;
							} else {
								if (data0 < 1 || isNaN(data0)) {
									validate76.errors = [
										{
											instancePath: instancePath + "/sequence",
											schemaPath: "#/properties/sequence/minimum",
											keyword: "minimum",
											params: { comparison: ">=", limit: 1 },
											message: "must be >= 1",
										},
									];
									return false;
								}
							}
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.operationId !== undefined) {
						let data1 = data.operationId;
						const _errs3 = errors;
						const _errs4 = errors;
						if (errors === _errs4) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									validate76.errors = [
										{
											instancePath: instancePath + "/operationId",
											schemaPath: "common.schema.json#/$defs/Id/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										},
									];
									return false;
								}
							} else {
								validate76.errors = [
									{
										instancePath: instancePath + "/operationId",
										schemaPath: "common.schema.json#/$defs/Id/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									},
								];
								return false;
							}
						}
						var valid0 = _errs3 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.snapshotId !== undefined) {
							let data2 = data.snapshotId;
							const _errs6 = errors;
							const _errs7 = errors;
							if (errors === _errs7) {
								if (typeof data2 === "string") {
									if (func1(data2) < 1) {
										validate76.errors = [
											{
												instancePath: instancePath + "/snapshotId",
												schemaPath: "common.schema.json#/$defs/Id/minLength",
												keyword: "minLength",
												params: { limit: 1 },
												message: "must NOT have fewer than 1 characters",
											},
										];
										return false;
									}
								} else {
									validate76.errors = [
										{
											instancePath: instancePath + "/snapshotId",
											schemaPath: "common.schema.json#/$defs/Id/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										},
									];
									return false;
								}
							}
							var valid0 = _errs6 === errors;
						} else {
							var valid0 = true;
						}
						if (valid0) {
							if (data.action !== undefined) {
								const _errs9 = errors;
								if (
									!validate77(data.action, {
										instancePath: instancePath + "/action",
										parentData: data,
										parentDataProperty: "action",
										rootData,
										dynamicAnchors,
									})
								) {
									vErrors =
										vErrors === null ? validate77.errors : vErrors.concat(validate77.errors);
									errors = vErrors.length;
								}
								var valid0 = _errs9 === errors;
							} else {
								var valid0 = true;
							}
							if (valid0) {
								if (data.actorId !== undefined) {
									let data4 = data.actorId;
									const _errs10 = errors;
									const _errs11 = errors;
									if (errors === _errs11) {
										if (typeof data4 === "string") {
											if (func1(data4) < 1) {
												validate76.errors = [
													{
														instancePath: instancePath + "/actorId",
														schemaPath: "common.schema.json#/$defs/Id/minLength",
														keyword: "minLength",
														params: { limit: 1 },
														message: "must NOT have fewer than 1 characters",
													},
												];
												return false;
											}
										} else {
											validate76.errors = [
												{
													instancePath: instancePath + "/actorId",
													schemaPath: "common.schema.json#/$defs/Id/type",
													keyword: "type",
													params: { type: "string" },
													message: "must be string",
												},
											];
											return false;
										}
									}
									var valid0 = _errs10 === errors;
								} else {
									var valid0 = true;
								}
								if (valid0) {
									if (data.reviewId !== undefined) {
										let data5 = data.reviewId;
										const _errs13 = errors;
										const _errs14 = errors;
										if (errors === _errs14) {
											if (typeof data5 === "string") {
												if (func1(data5) < 1) {
													validate76.errors = [
														{
															instancePath: instancePath + "/reviewId",
															schemaPath: "common.schema.json#/$defs/Id/minLength",
															keyword: "minLength",
															params: { limit: 1 },
															message: "must NOT have fewer than 1 characters",
														},
													];
													return false;
												}
											} else {
												validate76.errors = [
													{
														instancePath: instancePath + "/reviewId",
														schemaPath: "common.schema.json#/$defs/Id/type",
														keyword: "type",
														params: { type: "string" },
														message: "must be string",
													},
												];
												return false;
											}
										}
										var valid0 = _errs13 === errors;
									} else {
										var valid0 = true;
									}
									if (valid0) {
										if (data.comparisonId !== undefined) {
											let data6 = data.comparisonId;
											const _errs16 = errors;
											const _errs17 = errors;
											if (errors === _errs17) {
												if (typeof data6 === "string") {
													if (func1(data6) < 1) {
														validate76.errors = [
															{
																instancePath: instancePath + "/comparisonId",
																schemaPath: "common.schema.json#/$defs/Id/minLength",
																keyword: "minLength",
																params: { limit: 1 },
																message: "must NOT have fewer than 1 characters",
															},
														];
														return false;
													}
												} else {
													validate76.errors = [
														{
															instancePath: instancePath + "/comparisonId",
															schemaPath: "common.schema.json#/$defs/Id/type",
															keyword: "type",
															params: { type: "string" },
															message: "must be string",
														},
													];
													return false;
												}
											}
											var valid0 = _errs16 === errors;
										} else {
											var valid0 = true;
										}
										if (valid0) {
											if (data.at !== undefined) {
												let data7 = data.at;
												const _errs19 = errors;
												const _errs20 = errors;
												if (errors === _errs20) {
													if (typeof data7 === "string") {
														if (!pattern11.test(data7)) {
															validate76.errors = [
																{
																	instancePath: instancePath + "/at",
																	schemaPath: "common.schema.json#/$defs/Timestamp/pattern",
																	keyword: "pattern",
																	params: {
																		pattern:
																			"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?Z$",
																	},
																	message:
																		'must match pattern "' +
																		"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?Z$" +
																		'"',
																},
															];
															return false;
														}
													} else {
														validate76.errors = [
															{
																instancePath: instancePath + "/at",
																schemaPath: "common.schema.json#/$defs/Timestamp/type",
																keyword: "type",
																params: { type: "string" },
																message: "must be string",
															},
														];
														return false;
													}
												}
												var valid0 = _errs19 === errors;
											} else {
												var valid0 = true;
											}
										}
									}
								}
							}
						}
					}
				}
			}
		} else {
			validate76.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate76.errors = vErrors;
	return errors === 0;
}
validate76.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{
		props: Object.assign(Object.create(emptyObj0), {
			sequence: true,
			operationId: true,
			snapshotId: true,
			action: true,
			actorId: true,
			reviewId: true,
			comparisonId: true,
			at: true,
		}),
	},
);
export const reviewEventRequest = validate80;
const schema197 = {
	$schema: "https://json-schema.org/draft/2020-12/schema",
	$id: "review-event-request.schema.json",
	title: "ReviewEventRequest",
	description: "What a reviewer asks to add to a review. The server sets who asked and when.",
	type: "object",
	required: ["operationId", "snapshotId", "action"],
	properties: {
		operationId: {
			description: "One ID for each thing a reviewer does. A retry repeats it.",
			$ref: "common.schema.json#/$defs/Id",
		},
		snapshotId: {
			description: "The snapshot the reviewer had open.",
			$ref: "common.schema.json#/$defs/Id",
		},
		action: { $ref: "common.schema.json#/$defs/ReviewAction" },
	},
};
function validate81(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate81.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	const _errs0 = errors;
	let valid0 = false;
	let passing0 = null;
	const _errs1 = errors;
	if (errors === _errs1) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.kind === undefined && (missing0 = "kind")) ||
				(data.fileId === undefined && (missing0 = "fileId")) ||
				(data.contextDigest === undefined && (missing0 = "contextDigest"))
			) {
				const err0 = {
					instancePath,
					schemaPath: "#/oneOf/0/required",
					keyword: "required",
					params: { missingProperty: missing0 },
					message: "must have required property '" + missing0 + "'",
				};
				if (vErrors === null) {
					vErrors = [err0];
				} else {
					vErrors.push(err0);
				}
				errors++;
			} else {
				if (data.kind !== undefined) {
					const _errs3 = errors;
					if ("mark-file" !== data.kind) {
						const err1 = {
							instancePath: instancePath + "/kind",
							schemaPath: "#/oneOf/0/properties/kind/const",
							keyword: "const",
							params: { allowedValue: "mark-file" },
							message: "must be equal to constant",
						};
						if (vErrors === null) {
							vErrors = [err1];
						} else {
							vErrors.push(err1);
						}
						errors++;
					}
					var valid1 = _errs3 === errors;
				} else {
					var valid1 = true;
				}
				if (valid1) {
					if (data.fileId !== undefined) {
						let data1 = data.fileId;
						const _errs4 = errors;
						const _errs5 = errors;
						if (errors === _errs5) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									const err2 = {
										instancePath: instancePath + "/fileId",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									};
									if (vErrors === null) {
										vErrors = [err2];
									} else {
										vErrors.push(err2);
									}
									errors++;
								}
							} else {
								const err3 = {
									instancePath: instancePath + "/fileId",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								};
								if (vErrors === null) {
									vErrors = [err3];
								} else {
									vErrors.push(err3);
								}
								errors++;
							}
						}
						var valid1 = _errs4 === errors;
					} else {
						var valid1 = true;
					}
					if (valid1) {
						if (data.contextDigest !== undefined) {
							let data2 = data.contextDigest;
							const _errs7 = errors;
							const _errs8 = errors;
							if (errors === _errs8) {
								if (typeof data2 === "string") {
									if (!pattern9.test(data2)) {
										const err4 = {
											instancePath: instancePath + "/contextDigest",
											schemaPath: "common.schema.json#/$defs/Digest/pattern",
											keyword: "pattern",
											params: { pattern: "^sha256:[0-9a-f]{64}$" },
											message: 'must match pattern "' + "^sha256:[0-9a-f]{64}$" + '"',
										};
										if (vErrors === null) {
											vErrors = [err4];
										} else {
											vErrors.push(err4);
										}
										errors++;
									}
								} else {
									const err5 = {
										instancePath: instancePath + "/contextDigest",
										schemaPath: "common.schema.json#/$defs/Digest/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									};
									if (vErrors === null) {
										vErrors = [err5];
									} else {
										vErrors.push(err5);
									}
									errors++;
								}
							}
							var valid1 = _errs7 === errors;
						} else {
							var valid1 = true;
						}
					}
				}
			}
		} else {
			const err6 = {
				instancePath,
				schemaPath: "#/oneOf/0/type",
				keyword: "type",
				params: { type: "object" },
				message: "must be object",
			};
			if (vErrors === null) {
				vErrors = [err6];
			} else {
				vErrors.push(err6);
			}
			errors++;
		}
	}
	var _valid0 = _errs1 === errors;
	if (_valid0) {
		valid0 = true;
		passing0 = 0;
		var props0 = Object.create(emptyObj0);
		props0.kind = true;
		props0.fileId = true;
		props0.contextDigest = true;
	}
	const _errs10 = errors;
	if (errors === _errs10) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing1;
			if (
				(data.kind === undefined && (missing1 = "kind")) ||
				(data.fileId === undefined && (missing1 = "fileId"))
			) {
				const err7 = {
					instancePath,
					schemaPath: "#/oneOf/1/required",
					keyword: "required",
					params: { missingProperty: missing1 },
					message: "must have required property '" + missing1 + "'",
				};
				if (vErrors === null) {
					vErrors = [err7];
				} else {
					vErrors.push(err7);
				}
				errors++;
			} else {
				if (data.kind !== undefined) {
					const _errs12 = errors;
					if ("unmark-file" !== data.kind) {
						const err8 = {
							instancePath: instancePath + "/kind",
							schemaPath: "#/oneOf/1/properties/kind/const",
							keyword: "const",
							params: { allowedValue: "unmark-file" },
							message: "must be equal to constant",
						};
						if (vErrors === null) {
							vErrors = [err8];
						} else {
							vErrors.push(err8);
						}
						errors++;
					}
					var valid4 = _errs12 === errors;
				} else {
					var valid4 = true;
				}
				if (valid4) {
					if (data.fileId !== undefined) {
						let data4 = data.fileId;
						const _errs13 = errors;
						const _errs14 = errors;
						if (errors === _errs14) {
							if (typeof data4 === "string") {
								if (func1(data4) < 1) {
									const err9 = {
										instancePath: instancePath + "/fileId",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									};
									if (vErrors === null) {
										vErrors = [err9];
									} else {
										vErrors.push(err9);
									}
									errors++;
								}
							} else {
								const err10 = {
									instancePath: instancePath + "/fileId",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								};
								if (vErrors === null) {
									vErrors = [err10];
								} else {
									vErrors.push(err10);
								}
								errors++;
							}
						}
						var valid4 = _errs13 === errors;
					} else {
						var valid4 = true;
					}
				}
			}
		} else {
			const err11 = {
				instancePath,
				schemaPath: "#/oneOf/1/type",
				keyword: "type",
				params: { type: "object" },
				message: "must be object",
			};
			if (vErrors === null) {
				vErrors = [err11];
			} else {
				vErrors.push(err11);
			}
			errors++;
		}
	}
	var _valid0 = _errs10 === errors;
	if (_valid0 && valid0) {
		valid0 = false;
		passing0 = [passing0, 1];
	} else {
		if (_valid0) {
			valid0 = true;
			passing0 = 1;
			if (props0 !== true) {
				props0 = props0 || Object.create(emptyObj0);
				props0.kind = true;
				props0.fileId = true;
			}
		}
		const _errs16 = errors;
		if (errors === _errs16) {
			if (data && typeof data == "object" && !Array.isArray(data)) {
				let missing2;
				if (
					(data.kind === undefined && (missing2 = "kind")) ||
					(data.patternId === undefined && (missing2 = "patternId")) ||
					(data.manifestDigest === undefined && (missing2 = "manifestDigest"))
				) {
					const err12 = {
						instancePath,
						schemaPath: "#/oneOf/2/required",
						keyword: "required",
						params: { missingProperty: missing2 },
						message: "must have required property '" + missing2 + "'",
					};
					if (vErrors === null) {
						vErrors = [err12];
					} else {
						vErrors.push(err12);
					}
					errors++;
				} else {
					if (data.kind !== undefined) {
						const _errs18 = errors;
						if ("mark-group" !== data.kind) {
							const err13 = {
								instancePath: instancePath + "/kind",
								schemaPath: "#/oneOf/2/properties/kind/const",
								keyword: "const",
								params: { allowedValue: "mark-group" },
								message: "must be equal to constant",
							};
							if (vErrors === null) {
								vErrors = [err13];
							} else {
								vErrors.push(err13);
							}
							errors++;
						}
						var valid6 = _errs18 === errors;
					} else {
						var valid6 = true;
					}
					if (valid6) {
						if (data.patternId !== undefined) {
							let data6 = data.patternId;
							const _errs19 = errors;
							const _errs20 = errors;
							if (errors === _errs20) {
								if (typeof data6 === "string") {
									if (func1(data6) < 1) {
										const err14 = {
											instancePath: instancePath + "/patternId",
											schemaPath: "common.schema.json#/$defs/Id/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										};
										if (vErrors === null) {
											vErrors = [err14];
										} else {
											vErrors.push(err14);
										}
										errors++;
									}
								} else {
									const err15 = {
										instancePath: instancePath + "/patternId",
										schemaPath: "common.schema.json#/$defs/Id/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									};
									if (vErrors === null) {
										vErrors = [err15];
									} else {
										vErrors.push(err15);
									}
									errors++;
								}
							}
							var valid6 = _errs19 === errors;
						} else {
							var valid6 = true;
						}
						if (valid6) {
							if (data.manifestDigest !== undefined) {
								let data7 = data.manifestDigest;
								const _errs22 = errors;
								const _errs23 = errors;
								if (errors === _errs23) {
									if (typeof data7 === "string") {
										if (!pattern9.test(data7)) {
											const err16 = {
												instancePath: instancePath + "/manifestDigest",
												schemaPath: "common.schema.json#/$defs/Digest/pattern",
												keyword: "pattern",
												params: { pattern: "^sha256:[0-9a-f]{64}$" },
												message: 'must match pattern "' + "^sha256:[0-9a-f]{64}$" + '"',
											};
											if (vErrors === null) {
												vErrors = [err16];
											} else {
												vErrors.push(err16);
											}
											errors++;
										}
									} else {
										const err17 = {
											instancePath: instancePath + "/manifestDigest",
											schemaPath: "common.schema.json#/$defs/Digest/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										};
										if (vErrors === null) {
											vErrors = [err17];
										} else {
											vErrors.push(err17);
										}
										errors++;
									}
								}
								var valid6 = _errs22 === errors;
							} else {
								var valid6 = true;
							}
						}
					}
				}
			} else {
				const err18 = {
					instancePath,
					schemaPath: "#/oneOf/2/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				};
				if (vErrors === null) {
					vErrors = [err18];
				} else {
					vErrors.push(err18);
				}
				errors++;
			}
		}
		var _valid0 = _errs16 === errors;
		if (_valid0 && valid0) {
			valid0 = false;
			passing0 = [passing0, 2];
		} else {
			if (_valid0) {
				valid0 = true;
				passing0 = 2;
				if (props0 !== true) {
					props0 = props0 || Object.create(emptyObj0);
					props0.kind = true;
					props0.patternId = true;
					props0.manifestDigest = true;
				}
			}
			const _errs25 = errors;
			if (errors === _errs25) {
				if (data && typeof data == "object" && !Array.isArray(data)) {
					let missing3;
					if (
						(data.kind === undefined && (missing3 = "kind")) ||
						(data.batchId === undefined && (missing3 = "batchId"))
					) {
						const err19 = {
							instancePath,
							schemaPath: "#/oneOf/3/required",
							keyword: "required",
							params: { missingProperty: missing3 },
							message: "must have required property '" + missing3 + "'",
						};
						if (vErrors === null) {
							vErrors = [err19];
						} else {
							vErrors.push(err19);
						}
						errors++;
					} else {
						if (data.kind !== undefined) {
							const _errs27 = errors;
							if ("undo-group" !== data.kind) {
								const err20 = {
									instancePath: instancePath + "/kind",
									schemaPath: "#/oneOf/3/properties/kind/const",
									keyword: "const",
									params: { allowedValue: "undo-group" },
									message: "must be equal to constant",
								};
								if (vErrors === null) {
									vErrors = [err20];
								} else {
									vErrors.push(err20);
								}
								errors++;
							}
							var valid9 = _errs27 === errors;
						} else {
							var valid9 = true;
						}
						if (valid9) {
							if (data.batchId !== undefined) {
								let data9 = data.batchId;
								const _errs28 = errors;
								const _errs29 = errors;
								if (errors === _errs29) {
									if (typeof data9 === "string") {
										if (func1(data9) < 1) {
											const err21 = {
												instancePath: instancePath + "/batchId",
												schemaPath: "common.schema.json#/$defs/Id/minLength",
												keyword: "minLength",
												params: { limit: 1 },
												message: "must NOT have fewer than 1 characters",
											};
											if (vErrors === null) {
												vErrors = [err21];
											} else {
												vErrors.push(err21);
											}
											errors++;
										}
									} else {
										const err22 = {
											instancePath: instancePath + "/batchId",
											schemaPath: "common.schema.json#/$defs/Id/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										};
										if (vErrors === null) {
											vErrors = [err22];
										} else {
											vErrors.push(err22);
										}
										errors++;
									}
								}
								var valid9 = _errs28 === errors;
							} else {
								var valid9 = true;
							}
						}
					}
				} else {
					const err23 = {
						instancePath,
						schemaPath: "#/oneOf/3/type",
						keyword: "type",
						params: { type: "object" },
						message: "must be object",
					};
					if (vErrors === null) {
						vErrors = [err23];
					} else {
						vErrors.push(err23);
					}
					errors++;
				}
			}
			var _valid0 = _errs25 === errors;
			if (_valid0 && valid0) {
				valid0 = false;
				passing0 = [passing0, 3];
			} else {
				if (_valid0) {
					valid0 = true;
					passing0 = 3;
					if (props0 !== true) {
						props0 = props0 || Object.create(emptyObj0);
						props0.kind = true;
						props0.batchId = true;
					}
				}
				const _errs31 = errors;
				if (errors === _errs31) {
					if (data && typeof data == "object" && !Array.isArray(data)) {
						let missing4;
						if (
							(data.kind === undefined && (missing4 = "kind")) ||
							(data.commentId === undefined && (missing4 = "commentId")) ||
							(data.anchor === undefined && (missing4 = "anchor")) ||
							(data.body === undefined && (missing4 = "body"))
						) {
							const err24 = {
								instancePath,
								schemaPath: "#/oneOf/4/required",
								keyword: "required",
								params: { missingProperty: missing4 },
								message: "must have required property '" + missing4 + "'",
							};
							if (vErrors === null) {
								vErrors = [err24];
							} else {
								vErrors.push(err24);
							}
							errors++;
						} else {
							if (data.kind !== undefined) {
								const _errs33 = errors;
								if ("add-comment" !== data.kind) {
									const err25 = {
										instancePath: instancePath + "/kind",
										schemaPath: "#/oneOf/4/properties/kind/const",
										keyword: "const",
										params: { allowedValue: "add-comment" },
										message: "must be equal to constant",
									};
									if (vErrors === null) {
										vErrors = [err25];
									} else {
										vErrors.push(err25);
									}
									errors++;
								}
								var valid11 = _errs33 === errors;
							} else {
								var valid11 = true;
							}
							if (valid11) {
								if (data.commentId !== undefined) {
									let data11 = data.commentId;
									const _errs34 = errors;
									const _errs35 = errors;
									if (errors === _errs35) {
										if (typeof data11 === "string") {
											if (func1(data11) < 1) {
												const err26 = {
													instancePath: instancePath + "/commentId",
													schemaPath: "common.schema.json#/$defs/Id/minLength",
													keyword: "minLength",
													params: { limit: 1 },
													message: "must NOT have fewer than 1 characters",
												};
												if (vErrors === null) {
													vErrors = [err26];
												} else {
													vErrors.push(err26);
												}
												errors++;
											}
										} else {
											const err27 = {
												instancePath: instancePath + "/commentId",
												schemaPath: "common.schema.json#/$defs/Id/type",
												keyword: "type",
												params: { type: "string" },
												message: "must be string",
											};
											if (vErrors === null) {
												vErrors = [err27];
											} else {
												vErrors.push(err27);
											}
											errors++;
										}
									}
									var valid11 = _errs34 === errors;
								} else {
									var valid11 = true;
								}
								if (valid11) {
									if (data.anchor !== undefined) {
										const _errs37 = errors;
										if (
											!validate32(data.anchor, {
												instancePath: instancePath + "/anchor",
												parentData: data,
												parentDataProperty: "anchor",
												rootData,
												dynamicAnchors,
											})
										) {
											vErrors =
												vErrors === null ? validate32.errors : vErrors.concat(validate32.errors);
											errors = vErrors.length;
										}
										var valid11 = _errs37 === errors;
									} else {
										var valid11 = true;
									}
									if (valid11) {
										if (data.body !== undefined) {
											let data13 = data.body;
											const _errs38 = errors;
											const _errs39 = errors;
											if (errors === _errs39) {
												if (typeof data13 === "string") {
													if (func1(data13) < 1) {
														const err28 = {
															instancePath: instancePath + "/body",
															schemaPath: "common.schema.json#/$defs/Text/minLength",
															keyword: "minLength",
															params: { limit: 1 },
															message: "must NOT have fewer than 1 characters",
														};
														if (vErrors === null) {
															vErrors = [err28];
														} else {
															vErrors.push(err28);
														}
														errors++;
													}
												} else {
													const err29 = {
														instancePath: instancePath + "/body",
														schemaPath: "common.schema.json#/$defs/Text/type",
														keyword: "type",
														params: { type: "string" },
														message: "must be string",
													};
													if (vErrors === null) {
														vErrors = [err29];
													} else {
														vErrors.push(err29);
													}
													errors++;
												}
											}
											var valid11 = _errs38 === errors;
										} else {
											var valid11 = true;
										}
									}
								}
							}
						}
					} else {
						const err30 = {
							instancePath,
							schemaPath: "#/oneOf/4/type",
							keyword: "type",
							params: { type: "object" },
							message: "must be object",
						};
						if (vErrors === null) {
							vErrors = [err30];
						} else {
							vErrors.push(err30);
						}
						errors++;
					}
				}
				var _valid0 = _errs31 === errors;
				if (_valid0 && valid0) {
					valid0 = false;
					passing0 = [passing0, 4];
				} else {
					if (_valid0) {
						valid0 = true;
						passing0 = 4;
						if (props0 !== true) {
							props0 = props0 || Object.create(emptyObj0);
							props0.kind = true;
							props0.commentId = true;
							props0.anchor = true;
							props0.body = true;
						}
					}
					const _errs41 = errors;
					if (errors === _errs41) {
						if (data && typeof data == "object" && !Array.isArray(data)) {
							let missing5;
							if (
								(data.kind === undefined && (missing5 = "kind")) ||
								(data.commentId === undefined && (missing5 = "commentId"))
							) {
								const err31 = {
									instancePath,
									schemaPath: "#/oneOf/5/required",
									keyword: "required",
									params: { missingProperty: missing5 },
									message: "must have required property '" + missing5 + "'",
								};
								if (vErrors === null) {
									vErrors = [err31];
								} else {
									vErrors.push(err31);
								}
								errors++;
							} else {
								if (data.kind !== undefined) {
									const _errs43 = errors;
									if ("remove-comment" !== data.kind) {
										const err32 = {
											instancePath: instancePath + "/kind",
											schemaPath: "#/oneOf/5/properties/kind/const",
											keyword: "const",
											params: { allowedValue: "remove-comment" },
											message: "must be equal to constant",
										};
										if (vErrors === null) {
											vErrors = [err32];
										} else {
											vErrors.push(err32);
										}
										errors++;
									}
									var valid14 = _errs43 === errors;
								} else {
									var valid14 = true;
								}
								if (valid14) {
									if (data.commentId !== undefined) {
										let data15 = data.commentId;
										const _errs44 = errors;
										const _errs45 = errors;
										if (errors === _errs45) {
											if (typeof data15 === "string") {
												if (func1(data15) < 1) {
													const err33 = {
														instancePath: instancePath + "/commentId",
														schemaPath: "common.schema.json#/$defs/Id/minLength",
														keyword: "minLength",
														params: { limit: 1 },
														message: "must NOT have fewer than 1 characters",
													};
													if (vErrors === null) {
														vErrors = [err33];
													} else {
														vErrors.push(err33);
													}
													errors++;
												}
											} else {
												const err34 = {
													instancePath: instancePath + "/commentId",
													schemaPath: "common.schema.json#/$defs/Id/type",
													keyword: "type",
													params: { type: "string" },
													message: "must be string",
												};
												if (vErrors === null) {
													vErrors = [err34];
												} else {
													vErrors.push(err34);
												}
												errors++;
											}
										}
										var valid14 = _errs44 === errors;
									} else {
										var valid14 = true;
									}
								}
							}
						} else {
							const err35 = {
								instancePath,
								schemaPath: "#/oneOf/5/type",
								keyword: "type",
								params: { type: "object" },
								message: "must be object",
							};
							if (vErrors === null) {
								vErrors = [err35];
							} else {
								vErrors.push(err35);
							}
							errors++;
						}
					}
					var _valid0 = _errs41 === errors;
					if (_valid0 && valid0) {
						valid0 = false;
						passing0 = [passing0, 5];
					} else {
						if (_valid0) {
							valid0 = true;
							passing0 = 5;
							if (props0 !== true) {
								props0 = props0 || Object.create(emptyObj0);
								props0.kind = true;
								props0.commentId = true;
							}
						}
						const _errs47 = errors;
						if (errors === _errs47) {
							if (data && typeof data == "object" && !Array.isArray(data)) {
								let missing6;
								if (
									(data.kind === undefined && (missing6 = "kind")) ||
									(data.commentId === undefined && (missing6 = "commentId"))
								) {
									const err36 = {
										instancePath,
										schemaPath: "#/oneOf/6/required",
										keyword: "required",
										params: { missingProperty: missing6 },
										message: "must have required property '" + missing6 + "'",
									};
									if (vErrors === null) {
										vErrors = [err36];
									} else {
										vErrors.push(err36);
									}
									errors++;
								} else {
									if (data.kind !== undefined) {
										const _errs49 = errors;
										if ("restore-comment" !== data.kind) {
											const err37 = {
												instancePath: instancePath + "/kind",
												schemaPath: "#/oneOf/6/properties/kind/const",
												keyword: "const",
												params: { allowedValue: "restore-comment" },
												message: "must be equal to constant",
											};
											if (vErrors === null) {
												vErrors = [err37];
											} else {
												vErrors.push(err37);
											}
											errors++;
										}
										var valid16 = _errs49 === errors;
									} else {
										var valid16 = true;
									}
									if (valid16) {
										if (data.commentId !== undefined) {
											let data17 = data.commentId;
											const _errs50 = errors;
											const _errs51 = errors;
											if (errors === _errs51) {
												if (typeof data17 === "string") {
													if (func1(data17) < 1) {
														const err38 = {
															instancePath: instancePath + "/commentId",
															schemaPath: "common.schema.json#/$defs/Id/minLength",
															keyword: "minLength",
															params: { limit: 1 },
															message: "must NOT have fewer than 1 characters",
														};
														if (vErrors === null) {
															vErrors = [err38];
														} else {
															vErrors.push(err38);
														}
														errors++;
													}
												} else {
													const err39 = {
														instancePath: instancePath + "/commentId",
														schemaPath: "common.schema.json#/$defs/Id/type",
														keyword: "type",
														params: { type: "string" },
														message: "must be string",
													};
													if (vErrors === null) {
														vErrors = [err39];
													} else {
														vErrors.push(err39);
													}
													errors++;
												}
											}
											var valid16 = _errs50 === errors;
										} else {
											var valid16 = true;
										}
									}
								}
							} else {
								const err40 = {
									instancePath,
									schemaPath: "#/oneOf/6/type",
									keyword: "type",
									params: { type: "object" },
									message: "must be object",
								};
								if (vErrors === null) {
									vErrors = [err40];
								} else {
									vErrors.push(err40);
								}
								errors++;
							}
						}
						var _valid0 = _errs47 === errors;
						if (_valid0 && valid0) {
							valid0 = false;
							passing0 = [passing0, 6];
						} else {
							if (_valid0) {
								valid0 = true;
								passing0 = 6;
								if (props0 !== true) {
									props0 = props0 || Object.create(emptyObj0);
									props0.kind = true;
									props0.commentId = true;
								}
							}
							const _errs53 = errors;
							if (errors === _errs53) {
								if (data && typeof data == "object" && !Array.isArray(data)) {
									let missing7;
									if (
										(data.kind === undefined && (missing7 = "kind")) ||
										(data.evidenceId === undefined && (missing7 = "evidenceId"))
									) {
										const err41 = {
											instancePath,
											schemaPath: "#/oneOf/7/required",
											keyword: "required",
											params: { missingProperty: missing7 },
											message: "must have required property '" + missing7 + "'",
										};
										if (vErrors === null) {
											vErrors = [err41];
										} else {
											vErrors.push(err41);
										}
										errors++;
									} else {
										if (data.kind !== undefined) {
											const _errs55 = errors;
											if ("resolve-finding" !== data.kind) {
												const err42 = {
													instancePath: instancePath + "/kind",
													schemaPath: "#/oneOf/7/properties/kind/const",
													keyword: "const",
													params: { allowedValue: "resolve-finding" },
													message: "must be equal to constant",
												};
												if (vErrors === null) {
													vErrors = [err42];
												} else {
													vErrors.push(err42);
												}
												errors++;
											}
											var valid18 = _errs55 === errors;
										} else {
											var valid18 = true;
										}
										if (valid18) {
											if (data.evidenceId !== undefined) {
												let data19 = data.evidenceId;
												const _errs56 = errors;
												const _errs57 = errors;
												if (errors === _errs57) {
													if (typeof data19 === "string") {
														if (func1(data19) < 1) {
															const err43 = {
																instancePath: instancePath + "/evidenceId",
																schemaPath: "common.schema.json#/$defs/Id/minLength",
																keyword: "minLength",
																params: { limit: 1 },
																message: "must NOT have fewer than 1 characters",
															};
															if (vErrors === null) {
																vErrors = [err43];
															} else {
																vErrors.push(err43);
															}
															errors++;
														}
													} else {
														const err44 = {
															instancePath: instancePath + "/evidenceId",
															schemaPath: "common.schema.json#/$defs/Id/type",
															keyword: "type",
															params: { type: "string" },
															message: "must be string",
														};
														if (vErrors === null) {
															vErrors = [err44];
														} else {
															vErrors.push(err44);
														}
														errors++;
													}
												}
												var valid18 = _errs56 === errors;
											} else {
												var valid18 = true;
											}
										}
									}
								} else {
									const err45 = {
										instancePath,
										schemaPath: "#/oneOf/7/type",
										keyword: "type",
										params: { type: "object" },
										message: "must be object",
									};
									if (vErrors === null) {
										vErrors = [err45];
									} else {
										vErrors.push(err45);
									}
									errors++;
								}
							}
							var _valid0 = _errs53 === errors;
							if (_valid0 && valid0) {
								valid0 = false;
								passing0 = [passing0, 7];
							} else {
								if (_valid0) {
									valid0 = true;
									passing0 = 7;
									if (props0 !== true) {
										props0 = props0 || Object.create(emptyObj0);
										props0.kind = true;
										props0.evidenceId = true;
									}
								}
								const _errs59 = errors;
								if (errors === _errs59) {
									if (data && typeof data == "object" && !Array.isArray(data)) {
										let missing8;
										if (
											(data.kind === undefined && (missing8 = "kind")) ||
											(data.evidenceId === undefined && (missing8 = "evidenceId"))
										) {
											const err46 = {
												instancePath,
												schemaPath: "#/oneOf/8/required",
												keyword: "required",
												params: { missingProperty: missing8 },
												message: "must have required property '" + missing8 + "'",
											};
											if (vErrors === null) {
												vErrors = [err46];
											} else {
												vErrors.push(err46);
											}
											errors++;
										} else {
											if (data.kind !== undefined) {
												const _errs61 = errors;
												if ("reopen-finding" !== data.kind) {
													const err47 = {
														instancePath: instancePath + "/kind",
														schemaPath: "#/oneOf/8/properties/kind/const",
														keyword: "const",
														params: { allowedValue: "reopen-finding" },
														message: "must be equal to constant",
													};
													if (vErrors === null) {
														vErrors = [err47];
													} else {
														vErrors.push(err47);
													}
													errors++;
												}
												var valid20 = _errs61 === errors;
											} else {
												var valid20 = true;
											}
											if (valid20) {
												if (data.evidenceId !== undefined) {
													let data21 = data.evidenceId;
													const _errs62 = errors;
													const _errs63 = errors;
													if (errors === _errs63) {
														if (typeof data21 === "string") {
															if (func1(data21) < 1) {
																const err48 = {
																	instancePath: instancePath + "/evidenceId",
																	schemaPath: "common.schema.json#/$defs/Id/minLength",
																	keyword: "minLength",
																	params: { limit: 1 },
																	message: "must NOT have fewer than 1 characters",
																};
																if (vErrors === null) {
																	vErrors = [err48];
																} else {
																	vErrors.push(err48);
																}
																errors++;
															}
														} else {
															const err49 = {
																instancePath: instancePath + "/evidenceId",
																schemaPath: "common.schema.json#/$defs/Id/type",
																keyword: "type",
																params: { type: "string" },
																message: "must be string",
															};
															if (vErrors === null) {
																vErrors = [err49];
															} else {
																vErrors.push(err49);
															}
															errors++;
														}
													}
													var valid20 = _errs62 === errors;
												} else {
													var valid20 = true;
												}
											}
										}
									} else {
										const err50 = {
											instancePath,
											schemaPath: "#/oneOf/8/type",
											keyword: "type",
											params: { type: "object" },
											message: "must be object",
										};
										if (vErrors === null) {
											vErrors = [err50];
										} else {
											vErrors.push(err50);
										}
										errors++;
									}
								}
								var _valid0 = _errs59 === errors;
								if (_valid0 && valid0) {
									valid0 = false;
									passing0 = [passing0, 8];
								} else {
									if (_valid0) {
										valid0 = true;
										passing0 = 8;
										if (props0 !== true) {
											props0 = props0 || Object.create(emptyObj0);
											props0.kind = true;
											props0.evidenceId = true;
										}
									}
									const _errs65 = errors;
									if (errors === _errs65) {
										if (data && typeof data == "object" && !Array.isArray(data)) {
											let missing9;
											if (
												(data.kind === undefined && (missing9 = "kind")) ||
												(data.decision === undefined && (missing9 = "decision")) ||
												(data.body === undefined && (missing9 = "body"))
											) {
												const err51 = {
													instancePath,
													schemaPath: "#/oneOf/9/required",
													keyword: "required",
													params: { missingProperty: missing9 },
													message: "must have required property '" + missing9 + "'",
												};
												if (vErrors === null) {
													vErrors = [err51];
												} else {
													vErrors.push(err51);
												}
												errors++;
											} else {
												if (data.kind !== undefined) {
													const _errs67 = errors;
													if ("decide" !== data.kind) {
														const err52 = {
															instancePath: instancePath + "/kind",
															schemaPath: "#/oneOf/9/properties/kind/const",
															keyword: "const",
															params: { allowedValue: "decide" },
															message: "must be equal to constant",
														};
														if (vErrors === null) {
															vErrors = [err52];
														} else {
															vErrors.push(err52);
														}
														errors++;
													}
													var valid22 = _errs67 === errors;
												} else {
													var valid22 = true;
												}
												if (valid22) {
													if (data.decision !== undefined) {
														let data23 = data.decision;
														const _errs68 = errors;
														if (typeof data23 !== "string") {
															const err53 = {
																instancePath: instancePath + "/decision",
																schemaPath: "#/oneOf/9/properties/decision/type",
																keyword: "type",
																params: { type: "string" },
																message: "must be string",
															};
															if (vErrors === null) {
																vErrors = [err53];
															} else {
																vErrors.push(err53);
															}
															errors++;
														}
														if (!(
															data23 === "approve" ||
															data23 === "comment" ||
															data23 === "request-changes"
														)) {
															const err54 = {
																instancePath: instancePath + "/decision",
																schemaPath: "#/oneOf/9/properties/decision/enum",
																keyword: "enum",
																params: {
																	allowedValues: schema180.oneOf[9].properties.decision.enum,
																},
																message: "must be equal to one of the allowed values",
															};
															if (vErrors === null) {
																vErrors = [err54];
															} else {
																vErrors.push(err54);
															}
															errors++;
														}
														var valid22 = _errs68 === errors;
													} else {
														var valid22 = true;
													}
													if (valid22) {
														if (data.body !== undefined) {
															const _errs70 = errors;
															if (typeof data.body !== "string") {
																const err55 = {
																	instancePath: instancePath + "/body",
																	schemaPath: "#/oneOf/9/properties/body/type",
																	keyword: "type",
																	params: { type: "string" },
																	message: "must be string",
																};
																if (vErrors === null) {
																	vErrors = [err55];
																} else {
																	vErrors.push(err55);
																}
																errors++;
															}
															var valid22 = _errs70 === errors;
														} else {
															var valid22 = true;
														}
													}
												}
											}
										} else {
											const err56 = {
												instancePath,
												schemaPath: "#/oneOf/9/type",
												keyword: "type",
												params: { type: "object" },
												message: "must be object",
											};
											if (vErrors === null) {
												vErrors = [err56];
											} else {
												vErrors.push(err56);
											}
											errors++;
										}
									}
									var _valid0 = _errs65 === errors;
									if (_valid0 && valid0) {
										valid0 = false;
										passing0 = [passing0, 9];
									} else {
										if (_valid0) {
											valid0 = true;
											passing0 = 9;
											if (props0 !== true) {
												props0 = props0 || Object.create(emptyObj0);
												props0.kind = true;
												props0.decision = true;
												props0.body = true;
											}
										}
									}
								}
							}
						}
					}
				}
			}
		}
	}
	if (!valid0) {
		const err57 = {
			instancePath,
			schemaPath: "#/oneOf",
			keyword: "oneOf",
			params: { passingSchemas: passing0 },
			message: "must match exactly one schema in oneOf",
		};
		if (vErrors === null) {
			vErrors = [err57];
		} else {
			vErrors.push(err57);
		}
		errors++;
		validate81.errors = vErrors;
		return false;
	} else {
		errors = _errs0;
		if (vErrors !== null) {
			if (_errs0) {
				vErrors.length = _errs0;
			} else {
				vErrors = null;
			}
		}
	}
	validate81.errors = vErrors;
	evaluated0.props = props0;
	return errors === 0;
}
validate81.evaluated = { dynamicProps: true, dynamicItems: false };
function validate80(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	/*# sourceURL="review-event-request.schema.json" */ let vErrors = null;
	let errors = 0;
	const evaluated0 = validate80.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.operationId === undefined && (missing0 = "operationId")) ||
				(data.snapshotId === undefined && (missing0 = "snapshotId")) ||
				(data.action === undefined && (missing0 = "action"))
			) {
				validate80.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.operationId !== undefined) {
					let data0 = data.operationId;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate80.errors = [
									{
										instancePath: instancePath + "/operationId",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate80.errors = [
								{
									instancePath: instancePath + "/operationId",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.snapshotId !== undefined) {
						let data1 = data.snapshotId;
						const _errs4 = errors;
						const _errs5 = errors;
						if (errors === _errs5) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									validate80.errors = [
										{
											instancePath: instancePath + "/snapshotId",
											schemaPath: "common.schema.json#/$defs/Id/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										},
									];
									return false;
								}
							} else {
								validate80.errors = [
									{
										instancePath: instancePath + "/snapshotId",
										schemaPath: "common.schema.json#/$defs/Id/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									},
								];
								return false;
							}
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.action !== undefined) {
							const _errs7 = errors;
							if (
								!validate81(data.action, {
									instancePath: instancePath + "/action",
									parentData: data,
									parentDataProperty: "action",
									rootData,
									dynamicAnchors,
								})
							) {
								vErrors = vErrors === null ? validate81.errors : vErrors.concat(validate81.errors);
								errors = vErrors.length;
							}
							var valid0 = _errs7 === errors;
						} else {
							var valid0 = true;
						}
					}
				}
			}
		} else {
			validate80.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate80.errors = vErrors;
	return errors === 0;
}
validate80.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{
		props: Object.assign(Object.create(emptyObj0), {
			operationId: true,
			snapshotId: true,
			action: true,
		}),
	},
);
export const reviewMark = validate84;
const schema213 = {
	$schema: "https://json-schema.org/draft/2020-12/schema",
	$id: "review-mark.schema.json",
	title: "ReviewMark",
	type: "object",
	required: [
		"reviewerId",
		"reviewId",
		"comparisonId",
		"fileId",
		"patchDigest",
		"contextDigest",
		"operationId",
		"history",
	],
	properties: {
		reviewerId: { $ref: "common.schema.json#/$defs/Id" },
		reviewId: { $ref: "common.schema.json#/$defs/Id" },
		comparisonId: { $ref: "common.schema.json#/$defs/Id" },
		fileId: { $ref: "common.schema.json#/$defs/Id" },
		patchDigest: { $ref: "common.schema.json#/$defs/Digest" },
		contextDigest: { $ref: "common.schema.json#/$defs/Digest" },
		operationId: { $ref: "common.schema.json#/$defs/Id" },
		batchId: { $ref: "common.schema.json#/$defs/Id" },
		history: {
			description:
				"Every event on the mark, oldest first, so undo and reconsideration read the events.",
			type: "array",
			items: {
				title: "ReviewMarkEvent",
				type: "object",
				required: ["kind", "operationId", "actorId", "at"],
				properties: {
					kind: { type: "string", enum: ["marked", "unmarked"] },
					operationId: { $ref: "common.schema.json#/$defs/Id" },
					batchId: { $ref: "common.schema.json#/$defs/Id" },
					actorId: { $ref: "common.schema.json#/$defs/Id" },
					at: { $ref: "common.schema.json#/$defs/Timestamp" },
				},
			},
		},
	},
};
function validate84(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	/*# sourceURL="review-mark.schema.json" */ let vErrors = null;
	let errors = 0;
	const evaluated0 = validate84.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.reviewerId === undefined && (missing0 = "reviewerId")) ||
				(data.reviewId === undefined && (missing0 = "reviewId")) ||
				(data.comparisonId === undefined && (missing0 = "comparisonId")) ||
				(data.fileId === undefined && (missing0 = "fileId")) ||
				(data.patchDigest === undefined && (missing0 = "patchDigest")) ||
				(data.contextDigest === undefined && (missing0 = "contextDigest")) ||
				(data.operationId === undefined && (missing0 = "operationId")) ||
				(data.history === undefined && (missing0 = "history"))
			) {
				validate84.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.reviewerId !== undefined) {
					let data0 = data.reviewerId;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate84.errors = [
									{
										instancePath: instancePath + "/reviewerId",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate84.errors = [
								{
									instancePath: instancePath + "/reviewerId",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.reviewId !== undefined) {
						let data1 = data.reviewId;
						const _errs4 = errors;
						const _errs5 = errors;
						if (errors === _errs5) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									validate84.errors = [
										{
											instancePath: instancePath + "/reviewId",
											schemaPath: "common.schema.json#/$defs/Id/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										},
									];
									return false;
								}
							} else {
								validate84.errors = [
									{
										instancePath: instancePath + "/reviewId",
										schemaPath: "common.schema.json#/$defs/Id/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									},
								];
								return false;
							}
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.comparisonId !== undefined) {
							let data2 = data.comparisonId;
							const _errs7 = errors;
							const _errs8 = errors;
							if (errors === _errs8) {
								if (typeof data2 === "string") {
									if (func1(data2) < 1) {
										validate84.errors = [
											{
												instancePath: instancePath + "/comparisonId",
												schemaPath: "common.schema.json#/$defs/Id/minLength",
												keyword: "minLength",
												params: { limit: 1 },
												message: "must NOT have fewer than 1 characters",
											},
										];
										return false;
									}
								} else {
									validate84.errors = [
										{
											instancePath: instancePath + "/comparisonId",
											schemaPath: "common.schema.json#/$defs/Id/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										},
									];
									return false;
								}
							}
							var valid0 = _errs7 === errors;
						} else {
							var valid0 = true;
						}
						if (valid0) {
							if (data.fileId !== undefined) {
								let data3 = data.fileId;
								const _errs10 = errors;
								const _errs11 = errors;
								if (errors === _errs11) {
									if (typeof data3 === "string") {
										if (func1(data3) < 1) {
											validate84.errors = [
												{
													instancePath: instancePath + "/fileId",
													schemaPath: "common.schema.json#/$defs/Id/minLength",
													keyword: "minLength",
													params: { limit: 1 },
													message: "must NOT have fewer than 1 characters",
												},
											];
											return false;
										}
									} else {
										validate84.errors = [
											{
												instancePath: instancePath + "/fileId",
												schemaPath: "common.schema.json#/$defs/Id/type",
												keyword: "type",
												params: { type: "string" },
												message: "must be string",
											},
										];
										return false;
									}
								}
								var valid0 = _errs10 === errors;
							} else {
								var valid0 = true;
							}
							if (valid0) {
								if (data.patchDigest !== undefined) {
									let data4 = data.patchDigest;
									const _errs13 = errors;
									const _errs14 = errors;
									if (errors === _errs14) {
										if (typeof data4 === "string") {
											if (!pattern9.test(data4)) {
												validate84.errors = [
													{
														instancePath: instancePath + "/patchDigest",
														schemaPath: "common.schema.json#/$defs/Digest/pattern",
														keyword: "pattern",
														params: { pattern: "^sha256:[0-9a-f]{64}$" },
														message: 'must match pattern "' + "^sha256:[0-9a-f]{64}$" + '"',
													},
												];
												return false;
											}
										} else {
											validate84.errors = [
												{
													instancePath: instancePath + "/patchDigest",
													schemaPath: "common.schema.json#/$defs/Digest/type",
													keyword: "type",
													params: { type: "string" },
													message: "must be string",
												},
											];
											return false;
										}
									}
									var valid0 = _errs13 === errors;
								} else {
									var valid0 = true;
								}
								if (valid0) {
									if (data.contextDigest !== undefined) {
										let data5 = data.contextDigest;
										const _errs16 = errors;
										const _errs17 = errors;
										if (errors === _errs17) {
											if (typeof data5 === "string") {
												if (!pattern9.test(data5)) {
													validate84.errors = [
														{
															instancePath: instancePath + "/contextDigest",
															schemaPath: "common.schema.json#/$defs/Digest/pattern",
															keyword: "pattern",
															params: { pattern: "^sha256:[0-9a-f]{64}$" },
															message: 'must match pattern "' + "^sha256:[0-9a-f]{64}$" + '"',
														},
													];
													return false;
												}
											} else {
												validate84.errors = [
													{
														instancePath: instancePath + "/contextDigest",
														schemaPath: "common.schema.json#/$defs/Digest/type",
														keyword: "type",
														params: { type: "string" },
														message: "must be string",
													},
												];
												return false;
											}
										}
										var valid0 = _errs16 === errors;
									} else {
										var valid0 = true;
									}
									if (valid0) {
										if (data.operationId !== undefined) {
											let data6 = data.operationId;
											const _errs19 = errors;
											const _errs20 = errors;
											if (errors === _errs20) {
												if (typeof data6 === "string") {
													if (func1(data6) < 1) {
														validate84.errors = [
															{
																instancePath: instancePath + "/operationId",
																schemaPath: "common.schema.json#/$defs/Id/minLength",
																keyword: "minLength",
																params: { limit: 1 },
																message: "must NOT have fewer than 1 characters",
															},
														];
														return false;
													}
												} else {
													validate84.errors = [
														{
															instancePath: instancePath + "/operationId",
															schemaPath: "common.schema.json#/$defs/Id/type",
															keyword: "type",
															params: { type: "string" },
															message: "must be string",
														},
													];
													return false;
												}
											}
											var valid0 = _errs19 === errors;
										} else {
											var valid0 = true;
										}
										if (valid0) {
											if (data.batchId !== undefined) {
												let data7 = data.batchId;
												const _errs22 = errors;
												const _errs23 = errors;
												if (errors === _errs23) {
													if (typeof data7 === "string") {
														if (func1(data7) < 1) {
															validate84.errors = [
																{
																	instancePath: instancePath + "/batchId",
																	schemaPath: "common.schema.json#/$defs/Id/minLength",
																	keyword: "minLength",
																	params: { limit: 1 },
																	message: "must NOT have fewer than 1 characters",
																},
															];
															return false;
														}
													} else {
														validate84.errors = [
															{
																instancePath: instancePath + "/batchId",
																schemaPath: "common.schema.json#/$defs/Id/type",
																keyword: "type",
																params: { type: "string" },
																message: "must be string",
															},
														];
														return false;
													}
												}
												var valid0 = _errs22 === errors;
											} else {
												var valid0 = true;
											}
											if (valid0) {
												if (data.history !== undefined) {
													let data8 = data.history;
													const _errs25 = errors;
													if (errors === _errs25) {
														if (Array.isArray(data8)) {
															var valid9 = true;
															const len0 = data8.length;
															for (let i0 = 0; i0 < len0; i0++) {
																let data9 = data8[i0];
																const _errs27 = errors;
																if (errors === _errs27) {
																	if (data9 && typeof data9 == "object" && !Array.isArray(data9)) {
																		let missing1;
																		if (
																			(data9.kind === undefined && (missing1 = "kind")) ||
																			(data9.operationId === undefined &&
																				(missing1 = "operationId")) ||
																			(data9.actorId === undefined && (missing1 = "actorId")) ||
																			(data9.at === undefined && (missing1 = "at"))
																		) {
																			validate84.errors = [
																				{
																					instancePath: instancePath + "/history/" + i0,
																					schemaPath: "#/properties/history/items/required",
																					keyword: "required",
																					params: { missingProperty: missing1 },
																					message: "must have required property '" + missing1 + "'",
																				},
																			];
																			return false;
																		} else {
																			if (data9.kind !== undefined) {
																				let data10 = data9.kind;
																				const _errs29 = errors;
																				if (typeof data10 !== "string") {
																					validate84.errors = [
																						{
																							instancePath:
																								instancePath + "/history/" + i0 + "/kind",
																							schemaPath:
																								"#/properties/history/items/properties/kind/type",
																							keyword: "type",
																							params: { type: "string" },
																							message: "must be string",
																						},
																					];
																					return false;
																				}
																				if (!(data10 === "marked" || data10 === "unmarked")) {
																					validate84.errors = [
																						{
																							instancePath:
																								instancePath + "/history/" + i0 + "/kind",
																							schemaPath:
																								"#/properties/history/items/properties/kind/enum",
																							keyword: "enum",
																							params: {
																								allowedValues:
																									schema213.properties.history.items.properties.kind
																										.enum,
																							},
																							message: "must be equal to one of the allowed values",
																						},
																					];
																					return false;
																				}
																				var valid10 = _errs29 === errors;
																			} else {
																				var valid10 = true;
																			}
																			if (valid10) {
																				if (data9.operationId !== undefined) {
																					let data11 = data9.operationId;
																					const _errs31 = errors;
																					const _errs32 = errors;
																					if (errors === _errs32) {
																						if (typeof data11 === "string") {
																							if (func1(data11) < 1) {
																								validate84.errors = [
																									{
																										instancePath:
																											instancePath +
																											"/history/" +
																											i0 +
																											"/operationId",
																										schemaPath:
																											"common.schema.json#/$defs/Id/minLength",
																										keyword: "minLength",
																										params: { limit: 1 },
																										message:
																											"must NOT have fewer than 1 characters",
																									},
																								];
																								return false;
																							}
																						} else {
																							validate84.errors = [
																								{
																									instancePath:
																										instancePath +
																										"/history/" +
																										i0 +
																										"/operationId",
																									schemaPath: "common.schema.json#/$defs/Id/type",
																									keyword: "type",
																									params: { type: "string" },
																									message: "must be string",
																								},
																							];
																							return false;
																						}
																					}
																					var valid10 = _errs31 === errors;
																				} else {
																					var valid10 = true;
																				}
																				if (valid10) {
																					if (data9.batchId !== undefined) {
																						let data12 = data9.batchId;
																						const _errs34 = errors;
																						const _errs35 = errors;
																						if (errors === _errs35) {
																							if (typeof data12 === "string") {
																								if (func1(data12) < 1) {
																									validate84.errors = [
																										{
																											instancePath:
																												instancePath +
																												"/history/" +
																												i0 +
																												"/batchId",
																											schemaPath:
																												"common.schema.json#/$defs/Id/minLength",
																											keyword: "minLength",
																											params: { limit: 1 },
																											message:
																												"must NOT have fewer than 1 characters",
																										},
																									];
																									return false;
																								}
																							} else {
																								validate84.errors = [
																									{
																										instancePath:
																											instancePath + "/history/" + i0 + "/batchId",
																										schemaPath: "common.schema.json#/$defs/Id/type",
																										keyword: "type",
																										params: { type: "string" },
																										message: "must be string",
																									},
																								];
																								return false;
																							}
																						}
																						var valid10 = _errs34 === errors;
																					} else {
																						var valid10 = true;
																					}
																					if (valid10) {
																						if (data9.actorId !== undefined) {
																							let data13 = data9.actorId;
																							const _errs37 = errors;
																							const _errs38 = errors;
																							if (errors === _errs38) {
																								if (typeof data13 === "string") {
																									if (func1(data13) < 1) {
																										validate84.errors = [
																											{
																												instancePath:
																													instancePath +
																													"/history/" +
																													i0 +
																													"/actorId",
																												schemaPath:
																													"common.schema.json#/$defs/Id/minLength",
																												keyword: "minLength",
																												params: { limit: 1 },
																												message:
																													"must NOT have fewer than 1 characters",
																											},
																										];
																										return false;
																									}
																								} else {
																									validate84.errors = [
																										{
																											instancePath:
																												instancePath +
																												"/history/" +
																												i0 +
																												"/actorId",
																											schemaPath:
																												"common.schema.json#/$defs/Id/type",
																											keyword: "type",
																											params: { type: "string" },
																											message: "must be string",
																										},
																									];
																									return false;
																								}
																							}
																							var valid10 = _errs37 === errors;
																						} else {
																							var valid10 = true;
																						}
																						if (valid10) {
																							if (data9.at !== undefined) {
																								let data14 = data9.at;
																								const _errs40 = errors;
																								const _errs41 = errors;
																								if (errors === _errs41) {
																									if (typeof data14 === "string") {
																										if (!pattern11.test(data14)) {
																											validate84.errors = [
																												{
																													instancePath:
																														instancePath + "/history/" + i0 + "/at",
																													schemaPath:
																														"common.schema.json#/$defs/Timestamp/pattern",
																													keyword: "pattern",
																													params: {
																														pattern:
																															"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?Z$",
																													},
																													message:
																														'must match pattern "' +
																														"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?Z$" +
																														'"',
																												},
																											];
																											return false;
																										}
																									} else {
																										validate84.errors = [
																											{
																												instancePath:
																													instancePath + "/history/" + i0 + "/at",
																												schemaPath:
																													"common.schema.json#/$defs/Timestamp/type",
																												keyword: "type",
																												params: { type: "string" },
																												message: "must be string",
																											},
																										];
																										return false;
																									}
																								}
																								var valid10 = _errs40 === errors;
																							} else {
																								var valid10 = true;
																							}
																						}
																					}
																				}
																			}
																		}
																	} else {
																		validate84.errors = [
																			{
																				instancePath: instancePath + "/history/" + i0,
																				schemaPath: "#/properties/history/items/type",
																				keyword: "type",
																				params: { type: "object" },
																				message: "must be object",
																			},
																		];
																		return false;
																	}
																}
																var valid9 = _errs27 === errors;
																if (!valid9) {
																	break;
																}
															}
														} else {
															validate84.errors = [
																{
																	instancePath: instancePath + "/history",
																	schemaPath: "#/properties/history/type",
																	keyword: "type",
																	params: { type: "array" },
																	message: "must be array",
																},
															];
															return false;
														}
													}
													var valid0 = _errs25 === errors;
												} else {
													var valid0 = true;
												}
											}
										}
									}
								}
							}
						}
					}
				}
			}
		} else {
			validate84.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate84.errors = vErrors;
	return errors === 0;
}
validate84.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{
		props: Object.assign(Object.create(emptyObj0), {
			reviewerId: true,
			reviewId: true,
			comparisonId: true,
			fileId: true,
			patchDigest: true,
			contextDigest: true,
			operationId: true,
			batchId: true,
			history: true,
		}),
	},
);
export const reviewPath = validate85;
const schema226 = {
	$schema: "https://json-schema.org/draft/2020-12/schema",
	$id: "review-path.schema.json",
	title: "ReviewPath",
	type: "object",
	required: ["id", "question", "stops", "origin", "edgeIds"],
	properties: {
		id: { $ref: "common.schema.json#/$defs/Id" },
		question: { $ref: "common.schema.json#/$defs/Text" },
		stops: {
			description: "The narrative steps, in order.",
			type: "array",
			items: {
				title: "ReviewPathStop",
				type: "object",
				required: ["fileId", "anchor", "reason"],
				properties: {
					fileId: { $ref: "common.schema.json#/$defs/Id" },
					anchor: { $ref: "anchor.schema.json" },
					reason: { $ref: "common.schema.json#/$defs/Text" },
				},
			},
		},
		origin: { type: "string", enum: ["authored", "deterministic", "model"] },
		edgeIds: {
			description: "The dependency edges the path follows, by ID in the snapshot manifest.",
			type: "array",
			items: { $ref: "common.schema.json#/$defs/Id" },
		},
	},
};
function validate85(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	/*# sourceURL="review-path.schema.json" */ let vErrors = null;
	let errors = 0;
	const evaluated0 = validate85.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.id === undefined && (missing0 = "id")) ||
				(data.question === undefined && (missing0 = "question")) ||
				(data.stops === undefined && (missing0 = "stops")) ||
				(data.origin === undefined && (missing0 = "origin")) ||
				(data.edgeIds === undefined && (missing0 = "edgeIds"))
			) {
				validate85.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.id !== undefined) {
					let data0 = data.id;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate85.errors = [
									{
										instancePath: instancePath + "/id",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate85.errors = [
								{
									instancePath: instancePath + "/id",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.question !== undefined) {
						let data1 = data.question;
						const _errs4 = errors;
						const _errs5 = errors;
						if (errors === _errs5) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									validate85.errors = [
										{
											instancePath: instancePath + "/question",
											schemaPath: "common.schema.json#/$defs/Text/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										},
									];
									return false;
								}
							} else {
								validate85.errors = [
									{
										instancePath: instancePath + "/question",
										schemaPath: "common.schema.json#/$defs/Text/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									},
								];
								return false;
							}
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.stops !== undefined) {
							let data2 = data.stops;
							const _errs7 = errors;
							if (errors === _errs7) {
								if (Array.isArray(data2)) {
									var valid3 = true;
									const len0 = data2.length;
									for (let i0 = 0; i0 < len0; i0++) {
										let data3 = data2[i0];
										const _errs9 = errors;
										if (errors === _errs9) {
											if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
												let missing1;
												if (
													(data3.fileId === undefined && (missing1 = "fileId")) ||
													(data3.anchor === undefined && (missing1 = "anchor")) ||
													(data3.reason === undefined && (missing1 = "reason"))
												) {
													validate85.errors = [
														{
															instancePath: instancePath + "/stops/" + i0,
															schemaPath: "#/properties/stops/items/required",
															keyword: "required",
															params: { missingProperty: missing1 },
															message: "must have required property '" + missing1 + "'",
														},
													];
													return false;
												} else {
													if (data3.fileId !== undefined) {
														let data4 = data3.fileId;
														const _errs11 = errors;
														const _errs12 = errors;
														if (errors === _errs12) {
															if (typeof data4 === "string") {
																if (func1(data4) < 1) {
																	validate85.errors = [
																		{
																			instancePath: instancePath + "/stops/" + i0 + "/fileId",
																			schemaPath: "common.schema.json#/$defs/Id/minLength",
																			keyword: "minLength",
																			params: { limit: 1 },
																			message: "must NOT have fewer than 1 characters",
																		},
																	];
																	return false;
																}
															} else {
																validate85.errors = [
																	{
																		instancePath: instancePath + "/stops/" + i0 + "/fileId",
																		schemaPath: "common.schema.json#/$defs/Id/type",
																		keyword: "type",
																		params: { type: "string" },
																		message: "must be string",
																	},
																];
																return false;
															}
														}
														var valid4 = _errs11 === errors;
													} else {
														var valid4 = true;
													}
													if (valid4) {
														if (data3.anchor !== undefined) {
															const _errs14 = errors;
															if (
																!validate32(data3.anchor, {
																	instancePath: instancePath + "/stops/" + i0 + "/anchor",
																	parentData: data3,
																	parentDataProperty: "anchor",
																	rootData,
																	dynamicAnchors,
																})
															) {
																vErrors =
																	vErrors === null
																		? validate32.errors
																		: vErrors.concat(validate32.errors);
																errors = vErrors.length;
															}
															var valid4 = _errs14 === errors;
														} else {
															var valid4 = true;
														}
														if (valid4) {
															if (data3.reason !== undefined) {
																let data6 = data3.reason;
																const _errs15 = errors;
																const _errs16 = errors;
																if (errors === _errs16) {
																	if (typeof data6 === "string") {
																		if (func1(data6) < 1) {
																			validate85.errors = [
																				{
																					instancePath: instancePath + "/stops/" + i0 + "/reason",
																					schemaPath: "common.schema.json#/$defs/Text/minLength",
																					keyword: "minLength",
																					params: { limit: 1 },
																					message: "must NOT have fewer than 1 characters",
																				},
																			];
																			return false;
																		}
																	} else {
																		validate85.errors = [
																			{
																				instancePath: instancePath + "/stops/" + i0 + "/reason",
																				schemaPath: "common.schema.json#/$defs/Text/type",
																				keyword: "type",
																				params: { type: "string" },
																				message: "must be string",
																			},
																		];
																		return false;
																	}
																}
																var valid4 = _errs15 === errors;
															} else {
																var valid4 = true;
															}
														}
													}
												}
											} else {
												validate85.errors = [
													{
														instancePath: instancePath + "/stops/" + i0,
														schemaPath: "#/properties/stops/items/type",
														keyword: "type",
														params: { type: "object" },
														message: "must be object",
													},
												];
												return false;
											}
										}
										var valid3 = _errs9 === errors;
										if (!valid3) {
											break;
										}
									}
								} else {
									validate85.errors = [
										{
											instancePath: instancePath + "/stops",
											schemaPath: "#/properties/stops/type",
											keyword: "type",
											params: { type: "array" },
											message: "must be array",
										},
									];
									return false;
								}
							}
							var valid0 = _errs7 === errors;
						} else {
							var valid0 = true;
						}
						if (valid0) {
							if (data.origin !== undefined) {
								let data7 = data.origin;
								const _errs18 = errors;
								if (typeof data7 !== "string") {
									validate85.errors = [
										{
											instancePath: instancePath + "/origin",
											schemaPath: "#/properties/origin/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										},
									];
									return false;
								}
								if (!(data7 === "authored" || data7 === "deterministic" || data7 === "model")) {
									validate85.errors = [
										{
											instancePath: instancePath + "/origin",
											schemaPath: "#/properties/origin/enum",
											keyword: "enum",
											params: { allowedValues: schema226.properties.origin.enum },
											message: "must be equal to one of the allowed values",
										},
									];
									return false;
								}
								var valid0 = _errs18 === errors;
							} else {
								var valid0 = true;
							}
							if (valid0) {
								if (data.edgeIds !== undefined) {
									let data8 = data.edgeIds;
									const _errs20 = errors;
									if (errors === _errs20) {
										if (Array.isArray(data8)) {
											var valid7 = true;
											const len1 = data8.length;
											for (let i1 = 0; i1 < len1; i1++) {
												let data9 = data8[i1];
												const _errs22 = errors;
												const _errs23 = errors;
												if (errors === _errs23) {
													if (typeof data9 === "string") {
														if (func1(data9) < 1) {
															validate85.errors = [
																{
																	instancePath: instancePath + "/edgeIds/" + i1,
																	schemaPath: "common.schema.json#/$defs/Id/minLength",
																	keyword: "minLength",
																	params: { limit: 1 },
																	message: "must NOT have fewer than 1 characters",
																},
															];
															return false;
														}
													} else {
														validate85.errors = [
															{
																instancePath: instancePath + "/edgeIds/" + i1,
																schemaPath: "common.schema.json#/$defs/Id/type",
																keyword: "type",
																params: { type: "string" },
																message: "must be string",
															},
														];
														return false;
													}
												}
												var valid7 = _errs22 === errors;
												if (!valid7) {
													break;
												}
											}
										} else {
											validate85.errors = [
												{
													instancePath: instancePath + "/edgeIds",
													schemaPath: "#/properties/edgeIds/type",
													keyword: "type",
													params: { type: "array" },
													message: "must be array",
												},
											];
											return false;
										}
									}
									var valid0 = _errs20 === errors;
								} else {
									var valid0 = true;
								}
							}
						}
					}
				}
			}
		} else {
			validate85.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate85.errors = vErrors;
	return errors === 0;
}
validate85.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{
		props: Object.assign(Object.create(emptyObj0), {
			id: true,
			question: true,
			stops: true,
			origin: true,
			edgeIds: true,
		}),
	},
);
export const snapshotManifest = validate87;
const schema232 = {
	$schema: "https://json-schema.org/draft/2020-12/schema",
	$id: "snapshot-manifest.schema.json",
	title: "SnapshotManifest",
	description:
		"A snapshot's topology and references, apart from its patches. A count is read from its lists.",
	type: "object",
	required: [
		"schemaVersion",
		"snapshotId",
		"comparison",
		"analyzers",
		"systems",
		"subsystems",
		"files",
		"unchangedFiles",
		"edges",
		"coverage",
		"evidenceIds",
	],
	properties: {
		schemaVersion: { $ref: "common.schema.json#/$defs/SchemaVersion" },
		snapshotId: { $ref: "common.schema.json#/$defs/Id" },
		comparison: { $ref: "comparison.schema.json" },
		analyzers: { type: "array", items: { $ref: "common.schema.json#/$defs/Producer" } },
		systems: { type: "array", items: { $ref: "common.schema.json#/$defs/System" } },
		subsystems: { type: "array", items: { $ref: "common.schema.json#/$defs/Subsystem" } },
		ownership: {
			title: "SnapshotOwnership",
			description: "Where the owners on each side come from. A manifest without it doesn't say.",
			type: "object",
			required: ["base", "head"],
			properties: {
				base: { $ref: "#/$defs/OwnershipSource" },
				head: { $ref: "#/$defs/OwnershipSource" },
			},
		},
		files: { type: "array", items: { $ref: "file-change.schema.json" } },
		unchangedFiles: {
			description:
				"The files the comparison leaves as they are that an edge, an anchor or a behavior change refers to. A file is in files or here, never in both.",
			type: "array",
			items: { $ref: "common.schema.json#/$defs/UnchangedFile" },
		},
		edges: { type: "array", items: { $ref: "common.schema.json#/$defs/DependencyEdge" } },
		coverage: { type: "array", items: { $ref: "coverage.schema.json" } },
		evidenceIds: { type: "array", items: { $ref: "common.schema.json#/$defs/Id" } },
		patternSearch: { $ref: "#/$defs/PatternSearch" },
	},
	$defs: {
		PatternSearch: {
			title: "PatternSearch",
			description:
				"How the search for repeated edits ended. Only a complete one finds any, and a manifest without it doesn't say.",
			type: "string",
			enum: ["complete", "too-large", "out-of-time", "failed"],
		},
		OwnershipSource: {
			title: "OwnershipSource",
			type: "object",
			required: ["source"],
			properties: {
				source: {
					description:
						"`directories` means the owners are inferred from the folders, since `codespace.json` gave none.",
					type: "string",
					enum: ["codespace", "directories"],
				},
				problem: {
					description: "Why the revision's `codespace.json` couldn't be used, in one sentence.",
					$ref: "common.schema.json#/$defs/Text",
				},
			},
		},
	},
};
const schema258 = {
	title: "PatternSearch",
	description:
		"How the search for repeated edits ended. Only a complete one finds any, and a manifest without it doesn't say.",
	type: "string",
	enum: ["complete", "too-large", "out-of-time", "failed"],
};
function validate89(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate89.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.id === undefined && (missing0 = "id")) ||
				(data.version === undefined && (missing0 = "version"))
			) {
				validate89.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.id !== undefined) {
					let data0 = data.id;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate89.errors = [
									{
										instancePath: instancePath + "/id",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate89.errors = [
								{
									instancePath: instancePath + "/id",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.version !== undefined) {
						let data1 = data.version;
						const _errs4 = errors;
						const _errs5 = errors;
						if (errors === _errs5) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									validate89.errors = [
										{
											instancePath: instancePath + "/version",
											schemaPath: "#/$defs/Text/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										},
									];
									return false;
								}
							} else {
								validate89.errors = [
									{
										instancePath: instancePath + "/version",
										schemaPath: "#/$defs/Text/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									},
								];
								return false;
							}
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
				}
			}
		} else {
			validate89.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate89.errors = vErrors;
	return errors === 0;
}
validate89.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{ props: Object.assign(Object.create(emptyObj0), { id: true, version: true }) },
);
const schema238 = {
	title: "System",
	type: "object",
	required: ["id", "name"],
	properties: { id: { $ref: "common.schema.json#/$defs/Id" }, name: { type: "string" } },
};
function validate91(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate91.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.id === undefined && (missing0 = "id")) ||
				(data.name === undefined && (missing0 = "name"))
			) {
				validate91.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.id !== undefined) {
					let data0 = data.id;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate91.errors = [
									{
										instancePath: instancePath + "/id",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate91.errors = [
								{
									instancePath: instancePath + "/id",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.name !== undefined) {
						const _errs4 = errors;
						if (typeof data.name !== "string") {
							validate91.errors = [
								{
									instancePath: instancePath + "/name",
									schemaPath: "#/properties/name/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
				}
			}
		} else {
			validate91.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate91.errors = vErrors;
	return errors === 0;
}
validate91.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{ props: Object.assign(Object.create(emptyObj0), { id: true, name: true }) },
);
const schema240 = {
	title: "Subsystem",
	type: "object",
	required: ["id", "name", "systemId"],
	properties: {
		id: { $ref: "common.schema.json#/$defs/Id" },
		name: { type: "string" },
		systemId: { $ref: "common.schema.json#/$defs/Id" },
	},
};
function validate93(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate93.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.id === undefined && (missing0 = "id")) ||
				(data.name === undefined && (missing0 = "name")) ||
				(data.systemId === undefined && (missing0 = "systemId"))
			) {
				validate93.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.id !== undefined) {
					let data0 = data.id;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate93.errors = [
									{
										instancePath: instancePath + "/id",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate93.errors = [
								{
									instancePath: instancePath + "/id",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.name !== undefined) {
						const _errs4 = errors;
						if (typeof data.name !== "string") {
							validate93.errors = [
								{
									instancePath: instancePath + "/name",
									schemaPath: "#/properties/name/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.systemId !== undefined) {
							let data2 = data.systemId;
							const _errs6 = errors;
							const _errs7 = errors;
							if (errors === _errs7) {
								if (typeof data2 === "string") {
									if (func1(data2) < 1) {
										validate93.errors = [
											{
												instancePath: instancePath + "/systemId",
												schemaPath: "common.schema.json#/$defs/Id/minLength",
												keyword: "minLength",
												params: { limit: 1 },
												message: "must NOT have fewer than 1 characters",
											},
										];
										return false;
									}
								} else {
									validate93.errors = [
										{
											instancePath: instancePath + "/systemId",
											schemaPath: "common.schema.json#/$defs/Id/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										},
									];
									return false;
								}
							}
							var valid0 = _errs6 === errors;
						} else {
							var valid0 = true;
						}
					}
				}
			}
		} else {
			validate93.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate93.errors = vErrors;
	return errors === 0;
}
validate93.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{ props: Object.assign(Object.create(emptyObj0), { id: true, name: true, systemId: true }) },
);
const schema243 = {
	title: "OwnershipSource",
	type: "object",
	required: ["source"],
	properties: {
		source: {
			description:
				"`directories` means the owners are inferred from the folders, since `codespace.json` gave none.",
			type: "string",
			enum: ["codespace", "directories"],
		},
		problem: {
			description: "Why the revision's `codespace.json` couldn't be used, in one sentence.",
			$ref: "common.schema.json#/$defs/Text",
		},
	},
};
function validate95(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate95.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (data.source === undefined && (missing0 = "source")) {
				validate95.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.source !== undefined) {
					let data0 = data.source;
					const _errs1 = errors;
					if (typeof data0 !== "string") {
						validate95.errors = [
							{
								instancePath: instancePath + "/source",
								schemaPath: "#/properties/source/type",
								keyword: "type",
								params: { type: "string" },
								message: "must be string",
							},
						];
						return false;
					}
					if (!(data0 === "codespace" || data0 === "directories")) {
						validate95.errors = [
							{
								instancePath: instancePath + "/source",
								schemaPath: "#/properties/source/enum",
								keyword: "enum",
								params: { allowedValues: schema243.properties.source.enum },
								message: "must be equal to one of the allowed values",
							},
						];
						return false;
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.problem !== undefined) {
						let data1 = data.problem;
						const _errs3 = errors;
						const _errs4 = errors;
						if (errors === _errs4) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									validate95.errors = [
										{
											instancePath: instancePath + "/problem",
											schemaPath: "common.schema.json#/$defs/Text/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										},
									];
									return false;
								}
							} else {
								validate95.errors = [
									{
										instancePath: instancePath + "/problem",
										schemaPath: "common.schema.json#/$defs/Text/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									},
								];
								return false;
							}
						}
						var valid0 = _errs3 === errors;
					} else {
						var valid0 = true;
					}
				}
			}
		} else {
			validate95.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate95.errors = vErrors;
	return errors === 0;
}
validate95.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{ props: Object.assign(Object.create(emptyObj0), { source: true, problem: true }) },
);
const schema245 = {
	title: "UnchangedFile",
	description: "A file the comparison leaves as it is, at the one blob both revisions have.",
	type: "object",
	required: ["fileId", "path", "blob", "ownerIds"],
	properties: {
		fileId: { $ref: "common.schema.json#/$defs/Id" },
		path: { $ref: "#/$defs/Text" },
		blob: { $ref: "common.schema.json#/$defs/ObjectId" },
		ownerIds: {
			description: "Subsystem IDs: none for an unmapped file, two or more for ambiguous ownership.",
			type: "array",
			items: { $ref: "common.schema.json#/$defs/Id" },
		},
	},
};
function validate99(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate99.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.fileId === undefined && (missing0 = "fileId")) ||
				(data.path === undefined && (missing0 = "path")) ||
				(data.blob === undefined && (missing0 = "blob")) ||
				(data.ownerIds === undefined && (missing0 = "ownerIds"))
			) {
				validate99.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.fileId !== undefined) {
					let data0 = data.fileId;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate99.errors = [
									{
										instancePath: instancePath + "/fileId",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate99.errors = [
								{
									instancePath: instancePath + "/fileId",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.path !== undefined) {
						let data1 = data.path;
						const _errs4 = errors;
						const _errs5 = errors;
						if (errors === _errs5) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									validate99.errors = [
										{
											instancePath: instancePath + "/path",
											schemaPath: "#/$defs/Text/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										},
									];
									return false;
								}
							} else {
								validate99.errors = [
									{
										instancePath: instancePath + "/path",
										schemaPath: "#/$defs/Text/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									},
								];
								return false;
							}
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.blob !== undefined) {
							let data2 = data.blob;
							const _errs7 = errors;
							const _errs8 = errors;
							if (errors === _errs8) {
								if (typeof data2 === "string") {
									if (!pattern4.test(data2)) {
										validate99.errors = [
											{
												instancePath: instancePath + "/blob",
												schemaPath: "common.schema.json#/$defs/ObjectId/pattern",
												keyword: "pattern",
												params: { pattern: "^[0-9a-f]{40}([0-9a-f]{24})?$" },
												message: 'must match pattern "' + "^[0-9a-f]{40}([0-9a-f]{24})?$" + '"',
											},
										];
										return false;
									}
								} else {
									validate99.errors = [
										{
											instancePath: instancePath + "/blob",
											schemaPath: "common.schema.json#/$defs/ObjectId/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										},
									];
									return false;
								}
							}
							var valid0 = _errs7 === errors;
						} else {
							var valid0 = true;
						}
						if (valid0) {
							if (data.ownerIds !== undefined) {
								let data3 = data.ownerIds;
								const _errs10 = errors;
								if (errors === _errs10) {
									if (Array.isArray(data3)) {
										var valid4 = true;
										const len0 = data3.length;
										for (let i0 = 0; i0 < len0; i0++) {
											let data4 = data3[i0];
											const _errs12 = errors;
											const _errs13 = errors;
											if (errors === _errs13) {
												if (typeof data4 === "string") {
													if (func1(data4) < 1) {
														validate99.errors = [
															{
																instancePath: instancePath + "/ownerIds/" + i0,
																schemaPath: "common.schema.json#/$defs/Id/minLength",
																keyword: "minLength",
																params: { limit: 1 },
																message: "must NOT have fewer than 1 characters",
															},
														];
														return false;
													}
												} else {
													validate99.errors = [
														{
															instancePath: instancePath + "/ownerIds/" + i0,
															schemaPath: "common.schema.json#/$defs/Id/type",
															keyword: "type",
															params: { type: "string" },
															message: "must be string",
														},
													];
													return false;
												}
											}
											var valid4 = _errs12 === errors;
											if (!valid4) {
												break;
											}
										}
									} else {
										validate99.errors = [
											{
												instancePath: instancePath + "/ownerIds",
												schemaPath: "#/properties/ownerIds/type",
												keyword: "type",
												params: { type: "array" },
												message: "must be array",
											},
										];
										return false;
									}
								}
								var valid0 = _errs10 === errors;
							} else {
								var valid0 = true;
							}
						}
					}
				}
			}
		} else {
			validate99.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate99.errors = vErrors;
	return errors === 0;
}
validate99.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{
		props: Object.assign(Object.create(emptyObj0), {
			fileId: true,
			path: true,
			blob: true,
			ownerIds: true,
		}),
	},
);
function validate101(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	let vErrors = null;
	let errors = 0;
	const evaluated0 = validate101.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.id === undefined && (missing0 = "id")) ||
				(data.kind === undefined && (missing0 = "kind")) ||
				(data.sourceFileId === undefined && (missing0 = "sourceFileId")) ||
				(data.target === undefined && (missing0 = "target")) ||
				(data.status === undefined && (missing0 = "status")) ||
				(data.producer === undefined && (missing0 = "producer")) ||
				(data.anchors === undefined && (missing0 = "anchors"))
			) {
				validate101.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.id !== undefined) {
					let data0 = data.id;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (func1(data0) < 1) {
								validate101.errors = [
									{
										instancePath: instancePath + "/id",
										schemaPath: "common.schema.json#/$defs/Id/minLength",
										keyword: "minLength",
										params: { limit: 1 },
										message: "must NOT have fewer than 1 characters",
									},
								];
								return false;
							}
						} else {
							validate101.errors = [
								{
									instancePath: instancePath + "/id",
									schemaPath: "common.schema.json#/$defs/Id/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.kind !== undefined) {
						let data1 = data.kind;
						const _errs4 = errors;
						if (typeof data1 !== "string") {
							validate101.errors = [
								{
									instancePath: instancePath + "/kind",
									schemaPath: "#/properties/kind/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
						if (!(
							data1 === "imports" ||
							data1 === "calls" ||
							data1 === "implements" ||
							data1 === "extends" ||
							data1 === "publishes" ||
							data1 === "subscribes" ||
							data1 === "http" ||
							data1 === "grpc" ||
							data1 === "reads" ||
							data1 === "writes" ||
							data1 === "configures"
						)) {
							validate101.errors = [
								{
									instancePath: instancePath + "/kind",
									schemaPath: "#/properties/kind/enum",
									keyword: "enum",
									params: { allowedValues: schema64.properties.kind.enum },
									message: "must be equal to one of the allowed values",
								},
							];
							return false;
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.sourceFileId !== undefined) {
							let data2 = data.sourceFileId;
							const _errs6 = errors;
							const _errs7 = errors;
							if (errors === _errs7) {
								if (typeof data2 === "string") {
									if (func1(data2) < 1) {
										validate101.errors = [
											{
												instancePath: instancePath + "/sourceFileId",
												schemaPath: "common.schema.json#/$defs/Id/minLength",
												keyword: "minLength",
												params: { limit: 1 },
												message: "must NOT have fewer than 1 characters",
											},
										];
										return false;
									}
								} else {
									validate101.errors = [
										{
											instancePath: instancePath + "/sourceFileId",
											schemaPath: "common.schema.json#/$defs/Id/type",
											keyword: "type",
											params: { type: "string" },
											message: "must be string",
										},
									];
									return false;
								}
							}
							var valid0 = _errs6 === errors;
						} else {
							var valid0 = true;
						}
						if (valid0) {
							if (data.target !== undefined) {
								let data3 = data.target;
								const _errs9 = errors;
								const _errs10 = errors;
								let valid3 = false;
								let passing0 = null;
								const _errs11 = errors;
								if (errors === _errs11) {
									if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
										let missing1;
										if (
											(data3.kind === undefined && (missing1 = "kind")) ||
											(data3.fileId === undefined && (missing1 = "fileId"))
										) {
											const err0 = {
												instancePath: instancePath + "/target",
												schemaPath: "#/properties/target/oneOf/0/required",
												keyword: "required",
												params: { missingProperty: missing1 },
												message: "must have required property '" + missing1 + "'",
											};
											if (vErrors === null) {
												vErrors = [err0];
											} else {
												vErrors.push(err0);
											}
											errors++;
										} else {
											if (data3.kind !== undefined) {
												const _errs13 = errors;
												if ("file" !== data3.kind) {
													const err1 = {
														instancePath: instancePath + "/target/kind",
														schemaPath: "#/properties/target/oneOf/0/properties/kind/const",
														keyword: "const",
														params: { allowedValue: "file" },
														message: "must be equal to constant",
													};
													if (vErrors === null) {
														vErrors = [err1];
													} else {
														vErrors.push(err1);
													}
													errors++;
												}
												var valid4 = _errs13 === errors;
											} else {
												var valid4 = true;
											}
											if (valid4) {
												if (data3.fileId !== undefined) {
													let data5 = data3.fileId;
													const _errs14 = errors;
													const _errs15 = errors;
													if (errors === _errs15) {
														if (typeof data5 === "string") {
															if (func1(data5) < 1) {
																const err2 = {
																	instancePath: instancePath + "/target/fileId",
																	schemaPath: "common.schema.json#/$defs/Id/minLength",
																	keyword: "minLength",
																	params: { limit: 1 },
																	message: "must NOT have fewer than 1 characters",
																};
																if (vErrors === null) {
																	vErrors = [err2];
																} else {
																	vErrors.push(err2);
																}
																errors++;
															}
														} else {
															const err3 = {
																instancePath: instancePath + "/target/fileId",
																schemaPath: "common.schema.json#/$defs/Id/type",
																keyword: "type",
																params: { type: "string" },
																message: "must be string",
															};
															if (vErrors === null) {
																vErrors = [err3];
															} else {
																vErrors.push(err3);
															}
															errors++;
														}
													}
													var valid4 = _errs14 === errors;
												} else {
													var valid4 = true;
												}
											}
										}
									} else {
										const err4 = {
											instancePath: instancePath + "/target",
											schemaPath: "#/properties/target/oneOf/0/type",
											keyword: "type",
											params: { type: "object" },
											message: "must be object",
										};
										if (vErrors === null) {
											vErrors = [err4];
										} else {
											vErrors.push(err4);
										}
										errors++;
									}
								}
								var _valid0 = _errs11 === errors;
								if (_valid0) {
									valid3 = true;
									passing0 = 0;
									var props0 = Object.create(emptyObj0);
									props0.kind = true;
									props0.fileId = true;
								}
								const _errs17 = errors;
								if (errors === _errs17) {
									if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
										let missing2;
										if (
											(data3.kind === undefined && (missing2 = "kind")) ||
											(data3.reference === undefined && (missing2 = "reference"))
										) {
											const err5 = {
												instancePath: instancePath + "/target",
												schemaPath: "#/properties/target/oneOf/1/required",
												keyword: "required",
												params: { missingProperty: missing2 },
												message: "must have required property '" + missing2 + "'",
											};
											if (vErrors === null) {
												vErrors = [err5];
											} else {
												vErrors.push(err5);
											}
											errors++;
										} else {
											if (data3.kind !== undefined) {
												const _errs19 = errors;
												if ("unresolved" !== data3.kind) {
													const err6 = {
														instancePath: instancePath + "/target/kind",
														schemaPath: "#/properties/target/oneOf/1/properties/kind/const",
														keyword: "const",
														params: { allowedValue: "unresolved" },
														message: "must be equal to constant",
													};
													if (vErrors === null) {
														vErrors = [err6];
													} else {
														vErrors.push(err6);
													}
													errors++;
												}
												var valid6 = _errs19 === errors;
											} else {
												var valid6 = true;
											}
											if (valid6) {
												if (data3.reference !== undefined) {
													let data7 = data3.reference;
													const _errs20 = errors;
													const _errs21 = errors;
													if (errors === _errs21) {
														if (typeof data7 === "string") {
															if (func1(data7) < 1) {
																const err7 = {
																	instancePath: instancePath + "/target/reference",
																	schemaPath: "#/$defs/Text/minLength",
																	keyword: "minLength",
																	params: { limit: 1 },
																	message: "must NOT have fewer than 1 characters",
																};
																if (vErrors === null) {
																	vErrors = [err7];
																} else {
																	vErrors.push(err7);
																}
																errors++;
															}
														} else {
															const err8 = {
																instancePath: instancePath + "/target/reference",
																schemaPath: "#/$defs/Text/type",
																keyword: "type",
																params: { type: "string" },
																message: "must be string",
															};
															if (vErrors === null) {
																vErrors = [err8];
															} else {
																vErrors.push(err8);
															}
															errors++;
														}
													}
													var valid6 = _errs20 === errors;
												} else {
													var valid6 = true;
												}
											}
										}
									} else {
										const err9 = {
											instancePath: instancePath + "/target",
											schemaPath: "#/properties/target/oneOf/1/type",
											keyword: "type",
											params: { type: "object" },
											message: "must be object",
										};
										if (vErrors === null) {
											vErrors = [err9];
										} else {
											vErrors.push(err9);
										}
										errors++;
									}
								}
								var _valid0 = _errs17 === errors;
								if (_valid0 && valid3) {
									valid3 = false;
									passing0 = [passing0, 1];
								} else {
									if (_valid0) {
										valid3 = true;
										passing0 = 1;
										if (props0 !== true) {
											props0 = props0 || Object.create(emptyObj0);
											props0.kind = true;
											props0.reference = true;
										}
									}
								}
								if (!valid3) {
									const err10 = {
										instancePath: instancePath + "/target",
										schemaPath: "#/properties/target/oneOf",
										keyword: "oneOf",
										params: { passingSchemas: passing0 },
										message: "must match exactly one schema in oneOf",
									};
									if (vErrors === null) {
										vErrors = [err10];
									} else {
										vErrors.push(err10);
									}
									errors++;
									validate101.errors = vErrors;
									return false;
								} else {
									errors = _errs10;
									if (vErrors !== null) {
										if (_errs10) {
											vErrors.length = _errs10;
										} else {
											vErrors = null;
										}
									}
								}
								var valid0 = _errs9 === errors;
							} else {
								var valid0 = true;
							}
							if (valid0) {
								if (data.status !== undefined) {
									let data8 = data.status;
									const _errs23 = errors;
									if (typeof data8 !== "string") {
										validate101.errors = [
											{
												instancePath: instancePath + "/status",
												schemaPath: "#/$defs/DependencyEdgeStatus/type",
												keyword: "type",
												params: { type: "string" },
												message: "must be string",
											},
										];
										return false;
									}
									if (!(data8 === "resolved" || data8 === "unresolved" || data8 === "candidate")) {
										validate101.errors = [
											{
												instancePath: instancePath + "/status",
												schemaPath: "#/$defs/DependencyEdgeStatus/enum",
												keyword: "enum",
												params: { allowedValues: schema69.enum },
												message: "must be equal to one of the allowed values",
											},
										];
										return false;
									}
									var valid0 = _errs23 === errors;
								} else {
									var valid0 = true;
								}
								if (valid0) {
									if (data.oldStatus !== undefined) {
										let data9 = data.oldStatus;
										const _errs26 = errors;
										if (typeof data9 !== "string") {
											validate101.errors = [
												{
													instancePath: instancePath + "/oldStatus",
													schemaPath: "#/$defs/DependencyEdgeStatus/type",
													keyword: "type",
													params: { type: "string" },
													message: "must be string",
												},
											];
											return false;
										}
										if (!(
											data9 === "resolved" ||
											data9 === "unresolved" ||
											data9 === "candidate"
										)) {
											validate101.errors = [
												{
													instancePath: instancePath + "/oldStatus",
													schemaPath: "#/$defs/DependencyEdgeStatus/enum",
													keyword: "enum",
													params: { allowedValues: schema69.enum },
													message: "must be equal to one of the allowed values",
												},
											];
											return false;
										}
										var valid0 = _errs26 === errors;
									} else {
										var valid0 = true;
									}
									if (valid0) {
										if (data.producer !== undefined) {
											const _errs29 = errors;
											if (
												!validate30(data.producer, {
													instancePath: instancePath + "/producer",
													parentData: data,
													parentDataProperty: "producer",
													rootData,
													dynamicAnchors,
												})
											) {
												vErrors =
													vErrors === null ? validate30.errors : vErrors.concat(validate30.errors);
												errors = vErrors.length;
											}
											var valid0 = _errs29 === errors;
										} else {
											var valid0 = true;
										}
										if (valid0) {
											if (data.anchors !== undefined) {
												let data11 = data.anchors;
												const _errs30 = errors;
												if (errors === _errs30) {
													if (Array.isArray(data11)) {
														var valid10 = true;
														const len0 = data11.length;
														for (let i0 = 0; i0 < len0; i0++) {
															const _errs32 = errors;
															if (
																!validate32(data11[i0], {
																	instancePath: instancePath + "/anchors/" + i0,
																	parentData: data11,
																	parentDataProperty: i0,
																	rootData,
																	dynamicAnchors,
																})
															) {
																vErrors =
																	vErrors === null
																		? validate32.errors
																		: vErrors.concat(validate32.errors);
																errors = vErrors.length;
															}
															var valid10 = _errs32 === errors;
															if (!valid10) {
																break;
															}
														}
													} else {
														validate101.errors = [
															{
																instancePath: instancePath + "/anchors",
																schemaPath: "#/properties/anchors/type",
																keyword: "type",
																params: { type: "array" },
																message: "must be array",
															},
														];
														return false;
													}
												}
												var valid0 = _errs30 === errors;
											} else {
												var valid0 = true;
											}
										}
									}
								}
							}
						}
					}
				}
			}
		} else {
			validate101.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate101.errors = vErrors;
	return errors === 0;
}
validate101.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{
		props: Object.assign(Object.create(emptyObj0), {
			id: true,
			kind: true,
			sourceFileId: true,
			target: true,
			status: true,
			oldStatus: true,
			producer: true,
			anchors: true,
		}),
	},
);
function validate87(
	data,
	{ instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {},
) {
	/*# sourceURL="snapshot-manifest.schema.json" */ let vErrors = null;
	let errors = 0;
	const evaluated0 = validate87.evaluated;
	if (evaluated0.dynamicProps) {
		evaluated0.props = undefined;
	}
	if (evaluated0.dynamicItems) {
		evaluated0.items = undefined;
	}
	if (errors === 0) {
		if (data && typeof data == "object" && !Array.isArray(data)) {
			let missing0;
			if (
				(data.schemaVersion === undefined && (missing0 = "schemaVersion")) ||
				(data.snapshotId === undefined && (missing0 = "snapshotId")) ||
				(data.comparison === undefined && (missing0 = "comparison")) ||
				(data.analyzers === undefined && (missing0 = "analyzers")) ||
				(data.systems === undefined && (missing0 = "systems")) ||
				(data.subsystems === undefined && (missing0 = "subsystems")) ||
				(data.files === undefined && (missing0 = "files")) ||
				(data.unchangedFiles === undefined && (missing0 = "unchangedFiles")) ||
				(data.edges === undefined && (missing0 = "edges")) ||
				(data.coverage === undefined && (missing0 = "coverage")) ||
				(data.evidenceIds === undefined && (missing0 = "evidenceIds"))
			) {
				validate87.errors = [
					{
						instancePath,
						schemaPath: "#/required",
						keyword: "required",
						params: { missingProperty: missing0 },
						message: "must have required property '" + missing0 + "'",
					},
				];
				return false;
			} else {
				if (data.schemaVersion !== undefined) {
					let data0 = data.schemaVersion;
					const _errs1 = errors;
					const _errs2 = errors;
					if (errors === _errs2) {
						if (typeof data0 === "string") {
							if (!pattern19.test(data0)) {
								validate87.errors = [
									{
										instancePath: instancePath + "/schemaVersion",
										schemaPath: "common.schema.json#/$defs/SchemaVersion/pattern",
										keyword: "pattern",
										params: { pattern: "^[0-9]+\\.[0-9]+\\.[0-9]+$" },
										message: 'must match pattern "' + "^[0-9]+\\.[0-9]+\\.[0-9]+$" + '"',
									},
								];
								return false;
							}
						} else {
							validate87.errors = [
								{
									instancePath: instancePath + "/schemaVersion",
									schemaPath: "common.schema.json#/$defs/SchemaVersion/type",
									keyword: "type",
									params: { type: "string" },
									message: "must be string",
								},
							];
							return false;
						}
					}
					var valid0 = _errs1 === errors;
				} else {
					var valid0 = true;
				}
				if (valid0) {
					if (data.snapshotId !== undefined) {
						let data1 = data.snapshotId;
						const _errs4 = errors;
						const _errs5 = errors;
						if (errors === _errs5) {
							if (typeof data1 === "string") {
								if (func1(data1) < 1) {
									validate87.errors = [
										{
											instancePath: instancePath + "/snapshotId",
											schemaPath: "common.schema.json#/$defs/Id/minLength",
											keyword: "minLength",
											params: { limit: 1 },
											message: "must NOT have fewer than 1 characters",
										},
									];
									return false;
								}
							} else {
								validate87.errors = [
									{
										instancePath: instancePath + "/snapshotId",
										schemaPath: "common.schema.json#/$defs/Id/type",
										keyword: "type",
										params: { type: "string" },
										message: "must be string",
									},
								];
								return false;
							}
						}
						var valid0 = _errs4 === errors;
					} else {
						var valid0 = true;
					}
					if (valid0) {
						if (data.comparison !== undefined) {
							const _errs7 = errors;
							if (
								!validate60(data.comparison, {
									instancePath: instancePath + "/comparison",
									parentData: data,
									parentDataProperty: "comparison",
									rootData,
									dynamicAnchors,
								})
							) {
								vErrors = vErrors === null ? validate60.errors : vErrors.concat(validate60.errors);
								errors = vErrors.length;
							}
							var valid0 = _errs7 === errors;
						} else {
							var valid0 = true;
						}
						if (valid0) {
							if (data.analyzers !== undefined) {
								let data3 = data.analyzers;
								const _errs8 = errors;
								if (errors === _errs8) {
									if (Array.isArray(data3)) {
										var valid3 = true;
										const len0 = data3.length;
										for (let i0 = 0; i0 < len0; i0++) {
											const _errs10 = errors;
											if (
												!validate89(data3[i0], {
													instancePath: instancePath + "/analyzers/" + i0,
													parentData: data3,
													parentDataProperty: i0,
													rootData,
													dynamicAnchors,
												})
											) {
												vErrors =
													vErrors === null ? validate89.errors : vErrors.concat(validate89.errors);
												errors = vErrors.length;
											}
											var valid3 = _errs10 === errors;
											if (!valid3) {
												break;
											}
										}
									} else {
										validate87.errors = [
											{
												instancePath: instancePath + "/analyzers",
												schemaPath: "#/properties/analyzers/type",
												keyword: "type",
												params: { type: "array" },
												message: "must be array",
											},
										];
										return false;
									}
								}
								var valid0 = _errs8 === errors;
							} else {
								var valid0 = true;
							}
							if (valid0) {
								if (data.systems !== undefined) {
									let data5 = data.systems;
									const _errs11 = errors;
									if (errors === _errs11) {
										if (Array.isArray(data5)) {
											var valid4 = true;
											const len1 = data5.length;
											for (let i1 = 0; i1 < len1; i1++) {
												const _errs13 = errors;
												if (
													!validate91(data5[i1], {
														instancePath: instancePath + "/systems/" + i1,
														parentData: data5,
														parentDataProperty: i1,
														rootData,
														dynamicAnchors,
													})
												) {
													vErrors =
														vErrors === null
															? validate91.errors
															: vErrors.concat(validate91.errors);
													errors = vErrors.length;
												}
												var valid4 = _errs13 === errors;
												if (!valid4) {
													break;
												}
											}
										} else {
											validate87.errors = [
												{
													instancePath: instancePath + "/systems",
													schemaPath: "#/properties/systems/type",
													keyword: "type",
													params: { type: "array" },
													message: "must be array",
												},
											];
											return false;
										}
									}
									var valid0 = _errs11 === errors;
								} else {
									var valid0 = true;
								}
								if (valid0) {
									if (data.subsystems !== undefined) {
										let data7 = data.subsystems;
										const _errs14 = errors;
										if (errors === _errs14) {
											if (Array.isArray(data7)) {
												var valid5 = true;
												const len2 = data7.length;
												for (let i2 = 0; i2 < len2; i2++) {
													const _errs16 = errors;
													if (
														!validate93(data7[i2], {
															instancePath: instancePath + "/subsystems/" + i2,
															parentData: data7,
															parentDataProperty: i2,
															rootData,
															dynamicAnchors,
														})
													) {
														vErrors =
															vErrors === null
																? validate93.errors
																: vErrors.concat(validate93.errors);
														errors = vErrors.length;
													}
													var valid5 = _errs16 === errors;
													if (!valid5) {
														break;
													}
												}
											} else {
												validate87.errors = [
													{
														instancePath: instancePath + "/subsystems",
														schemaPath: "#/properties/subsystems/type",
														keyword: "type",
														params: { type: "array" },
														message: "must be array",
													},
												];
												return false;
											}
										}
										var valid0 = _errs14 === errors;
									} else {
										var valid0 = true;
									}
									if (valid0) {
										if (data.ownership !== undefined) {
											let data9 = data.ownership;
											const _errs17 = errors;
											if (errors === _errs17) {
												if (data9 && typeof data9 == "object" && !Array.isArray(data9)) {
													let missing1;
													if (
														(data9.base === undefined && (missing1 = "base")) ||
														(data9.head === undefined && (missing1 = "head"))
													) {
														validate87.errors = [
															{
																instancePath: instancePath + "/ownership",
																schemaPath: "#/properties/ownership/required",
																keyword: "required",
																params: { missingProperty: missing1 },
																message: "must have required property '" + missing1 + "'",
															},
														];
														return false;
													} else {
														if (data9.base !== undefined) {
															const _errs19 = errors;
															if (
																!validate95(data9.base, {
																	instancePath: instancePath + "/ownership/base",
																	parentData: data9,
																	parentDataProperty: "base",
																	rootData,
																	dynamicAnchors,
																})
															) {
																vErrors =
																	vErrors === null
																		? validate95.errors
																		: vErrors.concat(validate95.errors);
																errors = vErrors.length;
															}
															var valid6 = _errs19 === errors;
														} else {
															var valid6 = true;
														}
														if (valid6) {
															if (data9.head !== undefined) {
																const _errs20 = errors;
																if (
																	!validate95(data9.head, {
																		instancePath: instancePath + "/ownership/head",
																		parentData: data9,
																		parentDataProperty: "head",
																		rootData,
																		dynamicAnchors,
																	})
																) {
																	vErrors =
																		vErrors === null
																			? validate95.errors
																			: vErrors.concat(validate95.errors);
																	errors = vErrors.length;
																}
																var valid6 = _errs20 === errors;
															} else {
																var valid6 = true;
															}
														}
													}
												} else {
													validate87.errors = [
														{
															instancePath: instancePath + "/ownership",
															schemaPath: "#/properties/ownership/type",
															keyword: "type",
															params: { type: "object" },
															message: "must be object",
														},
													];
													return false;
												}
											}
											var valid0 = _errs17 === errors;
										} else {
											var valid0 = true;
										}
										if (valid0) {
											if (data.files !== undefined) {
												let data12 = data.files;
												const _errs21 = errors;
												if (errors === _errs21) {
													if (Array.isArray(data12)) {
														var valid7 = true;
														const len3 = data12.length;
														for (let i3 = 0; i3 < len3; i3++) {
															const _errs23 = errors;
															if (
																!validate63(data12[i3], {
																	instancePath: instancePath + "/files/" + i3,
																	parentData: data12,
																	parentDataProperty: i3,
																	rootData,
																	dynamicAnchors,
																})
															) {
																vErrors =
																	vErrors === null
																		? validate63.errors
																		: vErrors.concat(validate63.errors);
																errors = vErrors.length;
															}
															var valid7 = _errs23 === errors;
															if (!valid7) {
																break;
															}
														}
													} else {
														validate87.errors = [
															{
																instancePath: instancePath + "/files",
																schemaPath: "#/properties/files/type",
																keyword: "type",
																params: { type: "array" },
																message: "must be array",
															},
														];
														return false;
													}
												}
												var valid0 = _errs21 === errors;
											} else {
												var valid0 = true;
											}
											if (valid0) {
												if (data.unchangedFiles !== undefined) {
													let data14 = data.unchangedFiles;
													const _errs24 = errors;
													if (errors === _errs24) {
														if (Array.isArray(data14)) {
															var valid8 = true;
															const len4 = data14.length;
															for (let i4 = 0; i4 < len4; i4++) {
																const _errs26 = errors;
																if (
																	!validate99(data14[i4], {
																		instancePath: instancePath + "/unchangedFiles/" + i4,
																		parentData: data14,
																		parentDataProperty: i4,
																		rootData,
																		dynamicAnchors,
																	})
																) {
																	vErrors =
																		vErrors === null
																			? validate99.errors
																			: vErrors.concat(validate99.errors);
																	errors = vErrors.length;
																}
																var valid8 = _errs26 === errors;
																if (!valid8) {
																	break;
																}
															}
														} else {
															validate87.errors = [
																{
																	instancePath: instancePath + "/unchangedFiles",
																	schemaPath: "#/properties/unchangedFiles/type",
																	keyword: "type",
																	params: { type: "array" },
																	message: "must be array",
																},
															];
															return false;
														}
													}
													var valid0 = _errs24 === errors;
												} else {
													var valid0 = true;
												}
												if (valid0) {
													if (data.edges !== undefined) {
														let data16 = data.edges;
														const _errs27 = errors;
														if (errors === _errs27) {
															if (Array.isArray(data16)) {
																var valid9 = true;
																const len5 = data16.length;
																for (let i5 = 0; i5 < len5; i5++) {
																	const _errs29 = errors;
																	if (
																		!validate101(data16[i5], {
																			instancePath: instancePath + "/edges/" + i5,
																			parentData: data16,
																			parentDataProperty: i5,
																			rootData,
																			dynamicAnchors,
																		})
																	) {
																		vErrors =
																			vErrors === null
																				? validate101.errors
																				: vErrors.concat(validate101.errors);
																		errors = vErrors.length;
																	}
																	var valid9 = _errs29 === errors;
																	if (!valid9) {
																		break;
																	}
																}
															} else {
																validate87.errors = [
																	{
																		instancePath: instancePath + "/edges",
																		schemaPath: "#/properties/edges/type",
																		keyword: "type",
																		params: { type: "array" },
																		message: "must be array",
																	},
																];
																return false;
															}
														}
														var valid0 = _errs27 === errors;
													} else {
														var valid0 = true;
													}
													if (valid0) {
														if (data.coverage !== undefined) {
															let data18 = data.coverage;
															const _errs30 = errors;
															if (errors === _errs30) {
																if (Array.isArray(data18)) {
																	var valid10 = true;
																	const len6 = data18.length;
																	for (let i6 = 0; i6 < len6; i6++) {
																		const _errs32 = errors;
																		if (
																			!validate41(data18[i6], {
																				instancePath: instancePath + "/coverage/" + i6,
																				parentData: data18,
																				parentDataProperty: i6,
																				rootData,
																				dynamicAnchors,
																			})
																		) {
																			vErrors =
																				vErrors === null
																					? validate41.errors
																					: vErrors.concat(validate41.errors);
																			errors = vErrors.length;
																		}
																		var valid10 = _errs32 === errors;
																		if (!valid10) {
																			break;
																		}
																	}
																} else {
																	validate87.errors = [
																		{
																			instancePath: instancePath + "/coverage",
																			schemaPath: "#/properties/coverage/type",
																			keyword: "type",
																			params: { type: "array" },
																			message: "must be array",
																		},
																	];
																	return false;
																}
															}
															var valid0 = _errs30 === errors;
														} else {
															var valid0 = true;
														}
														if (valid0) {
															if (data.evidenceIds !== undefined) {
																let data20 = data.evidenceIds;
																const _errs33 = errors;
																if (errors === _errs33) {
																	if (Array.isArray(data20)) {
																		var valid11 = true;
																		const len7 = data20.length;
																		for (let i7 = 0; i7 < len7; i7++) {
																			let data21 = data20[i7];
																			const _errs35 = errors;
																			const _errs36 = errors;
																			if (errors === _errs36) {
																				if (typeof data21 === "string") {
																					if (func1(data21) < 1) {
																						validate87.errors = [
																							{
																								instancePath: instancePath + "/evidenceIds/" + i7,
																								schemaPath:
																									"common.schema.json#/$defs/Id/minLength",
																								keyword: "minLength",
																								params: { limit: 1 },
																								message: "must NOT have fewer than 1 characters",
																							},
																						];
																						return false;
																					}
																				} else {
																					validate87.errors = [
																						{
																							instancePath: instancePath + "/evidenceIds/" + i7,
																							schemaPath: "common.schema.json#/$defs/Id/type",
																							keyword: "type",
																							params: { type: "string" },
																							message: "must be string",
																						},
																					];
																					return false;
																				}
																			}
																			var valid11 = _errs35 === errors;
																			if (!valid11) {
																				break;
																			}
																		}
																	} else {
																		validate87.errors = [
																			{
																				instancePath: instancePath + "/evidenceIds",
																				schemaPath: "#/properties/evidenceIds/type",
																				keyword: "type",
																				params: { type: "array" },
																				message: "must be array",
																			},
																		];
																		return false;
																	}
																}
																var valid0 = _errs33 === errors;
															} else {
																var valid0 = true;
															}
															if (valid0) {
																if (data.patternSearch !== undefined) {
																	let data22 = data.patternSearch;
																	const _errs38 = errors;
																	if (typeof data22 !== "string") {
																		validate87.errors = [
																			{
																				instancePath: instancePath + "/patternSearch",
																				schemaPath: "#/$defs/PatternSearch/type",
																				keyword: "type",
																				params: { type: "string" },
																				message: "must be string",
																			},
																		];
																		return false;
																	}
																	if (!(
																		data22 === "complete" ||
																		data22 === "too-large" ||
																		data22 === "out-of-time" ||
																		data22 === "failed"
																	)) {
																		validate87.errors = [
																			{
																				instancePath: instancePath + "/patternSearch",
																				schemaPath: "#/$defs/PatternSearch/enum",
																				keyword: "enum",
																				params: { allowedValues: schema258.enum },
																				message: "must be equal to one of the allowed values",
																			},
																		];
																		return false;
																	}
																	var valid0 = _errs38 === errors;
																} else {
																	var valid0 = true;
																}
															}
														}
													}
												}
											}
										}
									}
								}
							}
						}
					}
				}
			}
		} else {
			validate87.errors = [
				{
					instancePath,
					schemaPath: "#/type",
					keyword: "type",
					params: { type: "object" },
					message: "must be object",
				},
			];
			return false;
		}
	}
	validate87.errors = vErrors;
	return errors === 0;
}
validate87.evaluated = Object.assign(
	{ dynamicProps: false, dynamicItems: false },
	{
		props: Object.assign(Object.create(emptyObj0), {
			schemaVersion: true,
			snapshotId: true,
			comparison: true,
			analyzers: true,
			systems: true,
			subsystems: true,
			ownership: true,
			files: true,
			unchangedFiles: true,
			edges: true,
			coverage: true,
			evidenceIds: true,
			patternSearch: true,
		}),
	},
);

export const validators = {
	"analyzer-message": analyzerMessage,
	anchor: anchor,
	"api-error": apiError,
	"behavior-change": behaviorChange,
	"check-run": checkRun,
	codespace: codespace,
	commit: commit,
	comparison: comparison,
	coverage: coverage,
	evidence: evidence,
	"file-change": fileChange,
	"file-patch": filePatch,
	pattern: pattern,
	"pull-request": pullRequest,
	"review-event": reviewEvent,
	"review-event-request": reviewEventRequest,
	"review-mark": reviewMark,
	"review-path": reviewPath,
	"snapshot-manifest": snapshotManifest,
};
