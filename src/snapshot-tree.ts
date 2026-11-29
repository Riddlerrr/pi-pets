import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { join } from "node:path";

export const digest = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

// Hash the same entries and bytes that we copy, including empty directories.
export function treeHash(dir: string, copyTo?: string): string {
	if (!fs.lstatSync(dir).isDirectory()) throw Error(`Not a directory: ${dir}`);
	if (copyTo) fs.mkdirSync(copyTo, { mode: 0o700 });
	const entries = fs
		.readdirSync(dir)
		.sort()
		.map((name) => {
			const path = join(dir, name);
			const target = copyTo && join(copyTo, name);
			const stat = fs.lstatSync(path);
			if (stat.isDirectory()) return [name, "dir", treeHash(path, target)];
			if (!stat.isFile()) throw Error(`Unsupported action entry: ${path}`);
			const mode = target ? (stat.mode & 0o111 ? 0o500 : 0o400) : stat.mode & 0o7777;
			const bytes = fs.readFileSync(path);
			if (target) fs.writeFileSync(target, bytes, { mode, flag: "wx" });
			return [name, mode, digest(bytes)];
		});
	return digest(JSON.stringify(entries));
}
