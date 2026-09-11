import assert from "node:assert/strict";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import repoSemanticIndex, {
	buildSummaryPrompt,
	handleRepoSummary,
	handleRepoSummarySave,
	refreshIndex,
} from "./repo-semantic-index.ts";

function project(): string {
	return mkdtempSync(join(tmpdir(), "repo-semantic-index-"));
}

type SummaryDetails = {
	root: string;
	rows: Array<{ path: string; hash: string }>;
	stale: string[];
};

function details(result: { details?: unknown }): SummaryDetails {
	return result.details as SummaryDetails;
}

test("refreshIndex records files and folders while preserving summaries by content hash", () => {
	const root = project();
	try {
		writeFileSync(join(root, "notes.md"), "# Project\n");
		writeFileSync(join(root, ".gitignore"), "ignored\n");
		writeFileSync(join(root, "config.json"), "{}\n");
		writeFileSync(join(root, "index.html"), "<main />\n");
		writeFileSync(join(root, "Dockerfile"), "FROM scratch\n");
		writeFileSync(join(root, ".dockerignore"), "tmp\n");
		writeFileSync(join(root, "pnpm-lock.yaml"), "lockfileVersion: 9\n");
		writeFileSync(join(root, "cover.jpg"), "binary\n");
		writeFileSync(join(root, "demo.mp4"), "binary\n");
		writeFileSync(join(root, "logo.svg"), "<svg />\n");
		writeFileSync(join(root, "src.ts"), "export const value = 1;\n");
		writeFileSync(join(root, ".hidden"), "included\n");
		const first = refreshIndex(root);
		assert.deepEqual(Object.keys(first.files), [".hidden", "src.ts"]);
		assert.deepEqual(Object.keys(first.folders), ["."]);

		first.files["src.ts"].summary = {
			sourceHash: first.files["src.ts"].hash,
			text: "Exports the value.",
			updatedAt: "now",
		};
		const second = refreshIndex(root, first);
		assert.equal(second.files["src.ts"].summary?.text, "Exports the value.");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("repo_summary_save rejects stale writes and accepts the current hash", async () => {
	const root = project();
	try {
		const path = join(root, "src.ts");
		writeFileSync(path, "export const value = 1;\n");
		const initial = refreshIndex(root);
		const oldHash = initial.files["src.ts"].hash;
		writeFileSync(path, "export const value = 2;\n");

		const stale = await handleRepoSummarySave(root, {
			path: "src.ts",
			sourceHash: oldHash,
			summary: "Old summary",
		});
		assert.equal(stale.isError, true);

		const current = details(
			await handleRepoSummary(root, { path: "src.ts", includeStale: true }),
		);
		const currentRow = current.rows.find(
			(row: { path: string }) => row.path === "src.ts",
		);
		if (!currentRow) throw new Error("src.ts summary row missing");
		const currentHash = currentRow.hash;
		const saved = await handleRepoSummarySave(root, {
			path: "src.ts",
			sourceHash: currentHash,
			summary: "Exports the current value.",
		});
		assert.equal(saved.isError, undefined);
		assert.match(
			readFileSync(join(root, ".pi/repo-summary/index.json"), "utf8"),
			/Exports the current value/,
		);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("the extension exposes an explicit full-summary build command", () => {
	const tools: string[] = [];
	const commands = new Map<
		string,
		{
			handler: (
				args: string,
				ctx: { ui: { notify(message: string): void } },
			) => void;
		}
	>();
	const messages: string[] = [];
	const events: string[] = [];
	const fakePi = {
		registerTool(tool: { name: string }) {
			tools.push(tool.name);
		},
		registerCommand(
			name: string,
			options: {
				handler: (
					args: string,
					ctx: { ui: { notify(message: string): void } },
				) => void;
			},
		) {
			commands.set(name, options);
		},
		sendUserMessage(message: string) {
			messages.push(message);
		},
		on(event: string) {
			events.push(event);
		},
	};
	repoSemanticIndex(fakePi as never);
	assert.deepEqual(tools, ["repo_summary", "repo_summary_save"]);
	assert.equal(commands.has("repo-summary"), true);
	commands.get("repo-summary")?.handler("src", { ui: { notify() {} } });
	assert.match(messages[0], /every stale or missing file and folder/);
	assert.match(messages[0], /Additional scope: src/);
	assert.equal(events[0], "before_agent_start");
	assert.match(buildSummaryPrompt(""), /Repeat repo_summary/);
});

test("summary builds prioritize production paths without omitting tests", async () => {
	const root = project();
	try {
		mkdirSync(join(root, "src"));
		mkdirSync(join(root, "tests"));
		writeFileSync(join(root, "src/feature.ts"), "export const feature = true;\n");
		writeFileSync(join(root, "tests/feature.test.ts"), "test(feature);\n");
		const result = details(await handleRepoSummary(root, { includeStale: true }));
		const paths = result.rows.map((row) => row.path);
		assert.deepEqual(paths, [
			".",
			"src",
			"src/feature.ts",
			"tests",
			"tests/feature.test.ts",
		]);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("repo_summary reports stale paths and bounded current context", async () => {
	const root = project();
	try {
		writeFileSync(join(root, "auth.ts"), "export function authenticate() {}\n");
		writeFileSync(join(root, "billing.ts"), "export function charge() {}\n");
		const result = details(await handleRepoSummary(root, { query: "auth" }));
		assert.equal(
			result.rows.length,
			0,
			"missing summaries are not presented as current context",
		);
		assert.deepEqual(result.stale, [".", "auth.ts", "billing.ts"]);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
