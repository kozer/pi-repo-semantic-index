declare module "node:crypto" {
	export function createHash(algorithm: string): {
		update(value: string | Uint8Array): { digest(encoding: "hex"): string };
	};
}

declare module "node:fs" {
	type Entry = {
		name: string;
		isDirectory(): boolean;
		isFile(): boolean;
	};
	export function mkdirSync(
		path: string,
		options?: { recursive?: boolean },
	): void;
	export function mkdtempSync(prefix: string): string;
	export function readFileSync(path: string, encoding: "utf8"): string;
	export function readFileSync(path: string): Uint8Array;
	export function readdirSync(
		path: string,
		options: { withFileTypes: true },
	): Entry[];
	export function renameSync(from: string, to: string): void;
	export function rmSync(
		path: string,
		options?: { recursive?: boolean; force?: boolean },
	): void;
	export function statSync(path: string): { size: number };
	export function writeFileSync(path: string, data: string): void;
	export function writeFileSync(
		path: string,
		data: string,
		encoding: "utf8",
	): void;
}

declare module "node:path" {
	export function dirname(path: string): string;
	export function join(...paths: string[]): string;
	export function relative(from: string, to: string): string;
	export function resolve(...paths: string[]): string;
	export const sep: string;
}

declare module "node:assert/strict" {
	const assert: {
		deepEqual(actual: unknown, expected: unknown, message?: string): void;
		equal(actual: unknown, expected: unknown, message?: string): void;
		match(actual: string, expected: RegExp, message?: string): void;
	};
	export default assert;
}

declare module "node:os" {
	export function tmpdir(): string;
}

declare module "node:test" {
	export function test(name: string, fn: () => unknown): void;
}
