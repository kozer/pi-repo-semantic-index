/// <reference path="./repo-semantic-index.node-shims.d.ts" />

import { createHash } from "node:crypto";
import {
	mkdirSync,
	readFileSync,
	readdirSync,
	renameSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

type Summary = {
	sourceHash: string;
	text: string;
	updatedAt: string;
};

type FileRecord = {
	bytes: number;
	hash: string;
	summary?: Summary;
};

type FolderRecord = {
	hash: string;
	files: number;
	summary?: Summary;
};

export type RepoSummaryIndex = {
	version: 1;
	root: string;
	updatedAt: string;
	files: Record<string, FileRecord>;
	folders: Record<string, FolderRecord>;
};

const INDEX_DIR = ".pi/repo-summary";
const INDEX_FILE = "index.json";
const MAX_FILE_BYTES = 512 * 1024;
const MAX_SUMMARY_CHARS = 2_000;
const DEFAULT_LIMIT = 24;
const EXCLUDED_DIRS = new Set([
	".git",
	".pi",
	"node_modules",
	"vendor",
	"dist",
	"build",
	"out",
	"target",
	"coverage",
	".cache",
	".next",
	".venv",
	"__pycache__",
]);
const EXCLUDED_MEDIA_EXTENSIONS = new Set([
	".avif",
	".bmp",
	".flac",
	".gif",
	".heic",
	".ico",
	".jpeg",
	".jpg",
	".m4a",
	".mkv",
	".mov",
	".mp3",
	".mp4",
	".mpeg",
	".mpg",
	".ogg",
	".opus",
	".png",
	".svg",
	".tif",
	".tiff",
	".wav",
	".webm",
	".webp",
]);

const REPO_SUMMARY_SCHEMA = {
	type: "object",
	properties: {
		query: {
			type: "string",
			description:
				"Optional task or concept to match against cached summaries and paths.",
		},
		path: {
			type: "string",
			description: "Optional file or folder path to scope the results.",
		},
		includeStale: {
			type: "boolean",
			description: "Include stale summaries as explicitly labelled context.",
		},
		limit: {
			type: "integer",
			minimum: 1,
			maximum: 100,
			description: "Maximum result count (default 24).",
		},
	},
	additionalProperties: false,
};

const REPO_SUMMARY_SAVE_SCHEMA = {
	type: "object",
	required: ["path", "sourceHash", "summary"],
	properties: {
		path: {
			type: "string",
			description: "Current project-relative file or folder path.",
		},
		sourceHash: {
			type: "string",
			description: "Hash returned by repo_summary for this path.",
		},
		summary: {
			type: "string",
			description:
				"Concise functionality summary, boundary, and important usage notes.",
		},
	},
	additionalProperties: false,
};

type ToolResult = {
	content: Array<{ type: "text"; text: string }>;
	details?: unknown;
	isError?: boolean;
};

type Tool = {
	name: string;
	label: string;
	description: string;
	promptSnippet?: string;
	promptGuidelines?: string[];
	parameters: unknown;
	execute: (...args: any[]) => Promise<ToolResult>;
};

type ExtensionAPI = {
	registerTool(tool: Tool): void;
	registerCommand(
		name: string,
		options: {
			description: string;
			handler: (
				args: string,
				ctx: { ui: { notify(message: string, level?: string): void } },
			) => void;
		},
	): void;
	sendUserMessage(
		content: string,
		options?: {
			deliverAs?: "steer" | "followUp";
			expandPromptTemplates?: boolean;
		},
	): void;
	on(
		event: "before_agent_start",
		handler: (event: BeforeAgentStartEvent) => BeforeAgentStartResult | undefined,
	): void;
};

type BeforeAgentStartEvent = {
	prompt: string;
	systemPrompt: string;
};

type BeforeAgentStartResult = {
	systemPrompt?: string;
};

function now(): string {
	return new Date().toISOString();
}

function hash(value: string | Uint8Array): string {
	return createHash("sha256").update(value).digest("hex");
}

function projectRelative(root: string, path: string): string {
	const absolute = resolve(root, path);
	const relativePath = relative(root, absolute).split(sep).join("/");
	if (
		relativePath.startsWith("../") ||
		relativePath === ".." ||
		absolute === root
	)
		return ".";
	return relativePath;
}

function indexPath(root: string): string {
	return join(root, INDEX_DIR, INDEX_FILE);
}

function emptyIndex(root: string): RepoSummaryIndex {
	return { version: 1, root, updatedAt: now(), files: {}, folders: {} };
}

function loadIndex(root: string): RepoSummaryIndex {
	try {
		const parsed = JSON.parse(
			readFileSync(indexPath(root), "utf8"),
		) as RepoSummaryIndex;
		if (
			parsed.version === 1 &&
			parsed.root === root &&
			parsed.files &&
			parsed.folders
		)
			return parsed;
	} catch {
		// A missing or corrupt cache is rebuilt from source files.
	}
	return emptyIndex(root);
}

function saveIndex(root: string, index: RepoSummaryIndex): void {
	const dir = dirname(indexPath(root));
	mkdirSync(dir, { recursive: true });
	const temporary = join(dir, `${INDEX_FILE}.tmp-${Date.now()}`);
	writeFileSync(temporary, `${JSON.stringify(index, null, 2)}\n`, "utf8");
	renameSync(temporary, indexPath(root));
}

function shouldSkipDirectory(name: string): boolean {
	return EXCLUDED_DIRS.has(name) || name.startsWith(".");
}

function shouldSkipFile(name: string): boolean {
	const lowerName = name.toLowerCase();
	const extension = lowerName.slice(lowerName.lastIndexOf("."));
	return (
		EXCLUDED_MEDIA_EXTENSIONS.has(extension) ||
		lowerName.endsWith(".md") ||
		lowerName.endsWith(".html") ||
		lowerName.endsWith(".htm") ||
		lowerName.endsWith(".json") ||
		lowerName === ".gitignore" ||
		lowerName.endsWith(".gitignore") ||
		lowerName.endsWith(".lock") ||
		lowerName.endsWith("-lock.yaml") ||
		lowerName.endsWith("-lock.yml") ||
		lowerName === "dockerfile" ||
		lowerName === ".dockerignore" ||
		lowerName === "dockerignore"
	);
}

function collectFiles(
	root: string,
	directory = root,
	result: string[] = [],
): string[] {
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		if (entry.isDirectory()) {
			if (!shouldSkipDirectory(entry.name))
				collectFiles(root, join(directory, entry.name), result);
			continue;
		}
		if (
			!entry.isFile() ||
			entry.name === INDEX_FILE ||
			shouldSkipFile(entry.name)
		)
			continue;
		const absolute = join(directory, entry.name);
		if (
			relative(root, absolute)
				.split(sep)
				.some((part: string) => EXCLUDED_DIRS.has(part))
		)
			continue;
		if (statSync(absolute).size <= MAX_FILE_BYTES) result.push(absolute);
	}
	return result.sort();
}

function parentFolders(path: string): string[] {
	const parts = path.split("/");
	const folders: string[] = ["."];
	for (let i = 1; i < parts.length; i += 1)
		folders.push(parts.slice(0, i).join("/"));
	return folders;
}

function folderHash(
	files: Record<string, FileRecord>,
	folder: string,
): { hash: string; count: number } {
	const prefix = folder === "." ? "" : `${folder}/`;
	const children = Object.entries(files)
		.filter(([path]) => path.startsWith(prefix))
		.map(([path, record]) => `${path}\0${record.hash}`)
		.sort()
		.join("\n");
	return {
		hash: hash(children),
		count: children ? children.split("\n").length : 0,
	};
}

export function refreshIndex(
	root: string,
	previous = loadIndex(root),
): RepoSummaryIndex {
	const files: Record<string, FileRecord> = {};
	const folders = new Set<string>(["."]);

	for (const absolute of collectFiles(root)) {
		const path = projectRelative(root, absolute);
		const content = readFileSync(absolute);
		for (const folder of parentFolders(path)) folders.add(folder);
		const fileHash = hash(content);
		const old = previous.files[path];
		files[path] = {
			bytes: content.byteLength,
			hash: fileHash,
			...(old?.summary ? { summary: old.summary } : {}),
		};
	}

	const nextFolders: Record<string, FolderRecord> = {};
	for (const folder of [...folders].sort()) {
		const current = folderHash(files, folder);
		const old = previous.folders[folder];
		nextFolders[folder] = {
			hash: current.hash,
			files: current.count,
			...(old?.summary ? { summary: old.summary } : {}),
		};
	}

	return { version: 1, root, updatedAt: now(), files, folders: nextFolders };
}

function summaryFresh(
	summary: Summary | undefined,
	sourceHash: string,
): boolean {
	return Boolean(summary && summary.sourceHash === sourceHash);
}

function isTestPath(path: string): boolean {
	const lowerPath = path.toLowerCase();
	return (
		lowerPath
			.split("/")
			.some((part) =>
				["test", "tests", "spec", "specs", "__tests__"].includes(part),
			) || /(^|[._-])(test|spec)([._-]|$)/.test(lowerPath)
	);
}

function stalePaths(index: RepoSummaryIndex): string[] {
	return [
		...Object.entries(index.files)
			.filter(([, record]) => !summaryFresh(record.summary, record.hash))
			.map(([path]) => path),
		...Object.entries(index.folders)
			.filter(([, record]) => !summaryFresh(record.summary, record.hash))
			.map(([path]) => path),
	].sort(
		(a, b) => Number(isTestPath(a)) - Number(isTestPath(b)) || a.localeCompare(b),
	);
}

function score(
	path: string,
	summary: string | undefined,
	query: string,
): number {
	const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
	const haystack = `${path} ${summary ?? ""}`.toLowerCase();
	return terms.reduce(
		(total, term) =>
			total +
			(path.toLowerCase().includes(term) ? 4 : 0) +
			(haystack.includes(term) ? 1 : 0),
		0,
	);
}

function context(
	index: RepoSummaryIndex,
	query: string,
	scopedPath: string | undefined,
	includeStale: boolean,
	limit: number,
) {
	const normalizedPath = scopedPath
		? projectRelative(index.root, scopedPath)
		: undefined;
	const rows = [
		...Object.entries(index.files).map(([path, record]) => ({
			path,
			kind: "file" as const,
			hash: record.hash,
			summary: record.summary,
		})),
		...Object.entries(index.folders).map(([path, record]) => ({
			path,
			kind: "folder" as const,
			hash: record.hash,
			summary: record.summary,
		})),
	]
		.filter(
			({ path }) =>
				!normalizedPath ||
				path === normalizedPath ||
				path.startsWith(`${normalizedPath}/`),
		)
		.filter(
			({ hash: sourceHash, summary }) =>
				includeStale || summaryFresh(summary, sourceHash),
		)
		.map((row) => ({
			...row,
			score: query ? score(row.path, row.summary?.text, query) : 0,
		}))
		.filter((row) => !query || row.score > 0)
		.sort(
			(a, b) =>
				(query
					? b.score - a.score
					: Number(isTestPath(a.path)) - Number(isTestPath(b.path))) ||
				a.path.localeCompare(b.path),
		)
		.slice(0, limit)
		.map(({ score: _score, ...row }) => ({
			...row,
			status: summaryFresh(row.summary, row.hash) ? "current" : "stale",
		}));
	return rows;
}

function textResult(
	text: string,
	details?: unknown,
	isError = false,
): ToolResult {
	return {
		content: [{ type: "text", text }],
		details,
		...(isError ? { isError: true } : {}),
	};
}

function formatContext(
	index: RepoSummaryIndex,
	rows: ReturnType<typeof context>,
): string {
	const stale = stalePaths(index);
	const lines = [
		"Repository summary index (orientation only; verify source before editing)",
		`root: ${index.root}`,
		`files: ${Object.keys(index.files).length}; folders: ${Object.keys(index.folders).length}`,
		`stale or missing summaries: ${stale.length}`,
	];
	for (const row of rows) {
		lines.push(
			`\n[${row.status}] ${row.kind} ${row.path} (hash ${row.hash.slice(0, 12)})`,
		);
		if (row.summary) lines.push(row.summary.text);
	}
	if (stale.length) {
		lines.push(
			"\nTo refresh a stale entry: read the relevant source, then call repo_summary_save with its current hash and a concise summary.",
		);
	}
	return lines.join("\n");
}

export async function handleRepoSummary(
	root: string,
	params: {
		query?: string;
		path?: string;
		includeStale?: boolean;
		limit?: number;
	},
): Promise<ToolResult> {
	const index = refreshIndex(resolve(root));
	saveIndex(index.root, index);
	const rows = context(
		index,
		params.query ?? "",
		params.path,
		params.includeStale ?? false,
		params.limit ?? DEFAULT_LIMIT,
	);
	return textResult(formatContext(index, rows), {
		root: index.root,
		rows,
		stale: stalePaths(index),
	});
}

export async function handleRepoSummarySave(
	root: string,
	params: { path: string; sourceHash: string; summary: string },
): Promise<ToolResult> {
	const projectRoot = resolve(root);
	const index = refreshIndex(projectRoot);
	const path = projectRelative(projectRoot, params.path);
	const record = index.files[path] ?? index.folders[path];
	if (!record)
		return textResult(
			`Cannot save summary: indexed path not found: ${path}`,
			undefined,
			true,
		);
	if (record.hash !== params.sourceHash) {
		return textResult(
			`Cannot save summary for ${path}: source changed. Current hash is ${record.hash}; reread it before saving.`,
			{ path, expectedHash: record.hash, suppliedHash: params.sourceHash },
			true,
		);
	}
	const text = params.summary.trim();
	if (!text || text.length > MAX_SUMMARY_CHARS) {
		return textResult(
			`Summary must contain 1-${MAX_SUMMARY_CHARS} characters.`,
			undefined,
			true,
		);
	}
	const summary = { sourceHash: record.hash, text, updatedAt: now() };
	if (index.files[path]) index.files[path].summary = summary;
	else if (index.folders[path]) index.folders[path].summary = summary;
	index.updatedAt = now();
	saveIndex(projectRoot, index);
	return textResult(`Saved current summary for ${path}.`, {
		path,
		sourceHash: record.hash,
	});
}

function broadPrompt(prompt: string): boolean {
	return /\b(codebase|repository|repo|implement|refactor|migrat|review|audit|investigat|feature)\b/i.test(
		prompt,
	);
}

export function buildSummaryPrompt(extra: string): string {
	return [
		"Build the durable repository semantic summary index for this project.",
		"Call repo_summary with includeStale=true and limit=100.",
		"For every stale or missing file and folder, inspect the relevant source with read and save a concise, factual summary using repo_summary_save and the exact current hash.",
		"Summarize non-test production/config files first; defer test/spec paths until the remaining non-test stale paths are complete, then summarize tests without omitting them. Summarize files by responsibility, public boundary, important collaborators, and safe editing notes. Summarize folders by purpose, major child areas, and ownership boundaries.",
		"Work in bounded sequential batches; do not invent summaries for unread source. Treat the index as orientation only and preserve source files unchanged.",
		"Repeat repo_summary until no stale or missing summaries remain, or report the remaining paths if the project is too large for this turn.",
		extra.trim() ? `Additional scope: ${extra.trim()}` : "",
	]
		.filter(Boolean)
		.join("\\n");
}

export default function repoSemanticIndex(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "repo_summary",
		label: "Repo Summary",
		description:
			"Refresh and query the durable project-local semantic repository summary index.",
		promptSnippet:
			"Orient broad or unfamiliar repository work with cached file and folder summaries.",
		promptGuidelines: [
			"Use repo_summary before broad or unfamiliar repository work; it refreshes structure locally and returns bounded cached summaries.",
			"Treat summaries as orientation, not source authority. Read exact files before editing.",
			"When you read a stale or missing target, save a concise current summary with repo_summary_save.",
		],
		parameters: REPO_SUMMARY_SCHEMA,
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			return handleRepoSummary(ctx.cwd, params);
		},
	});
	pi.registerTool({
		name: "repo_summary_save",
		label: "Save Repo Summary",
		description:
			"Persist a concise semantic file or folder summary bound to the current content hash.",
		promptSnippet:
			"Save a current file or folder functionality summary after reading it.",
		parameters: REPO_SUMMARY_SAVE_SCHEMA,
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			return handleRepoSummarySave(ctx.cwd, params);
		},
	});
	pi.registerCommand("repo-summary", {
		description:
			"Build or refresh durable semantic summaries for the current repository",
		handler: (args, ctx) => {
			pi.sendUserMessage(buildSummaryPrompt(args), {
				deliverAs: "followUp",
				expandPromptTemplates: false,
			});
			ctx.ui.notify("Repository summary build started.", "info");
		},
	});
	pi.on("before_agent_start", (event) => {
		if (!broadPrompt(event.prompt)) return;
		return {
			systemPrompt: `${event.systemPrompt}\n\nFor broad or unfamiliar repository work, use repo_summary first to identify relevant files and stale summaries. Read exact source before editing; save summaries only after verifying the current hash.`,
		};
	});
}
