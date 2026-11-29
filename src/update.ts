import * as fs from "node:fs";
import { join } from "node:path";
import pkg from "../package.json" with { type: "json" };
import { command, managed, output, ROOT, run, tryLock } from "./platform.ts";
import { activeRunIds } from "./runs.ts";

const releases = join(ROOT, "releases");
const current = join(ROOT, "current");
const installed = `releases/${pkg.version}`;

// Lock the release directory itself: readers only hold it until the worker has its per-run lock.
export async function withReleaseLock<T>(shared: boolean, fn: () => T | Promise<T>) {
	if (!managed) {
		if (shared) return fn();
		throw Error("Self-update requires a managed Linux installation. Update this checkout or package manually.");
	}
	const fd = fs.openSync(releases, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
	try {
		if (!tryLock(fd, shared)) throw Error("Release installation is busy; retry after the update or task launch.");
		if (!fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink() || fs.readlinkSync(current) !== installed)
			throw Error("This is not the current managed release. Run pistick through the installed launcher.");
		return await fn();
	} finally {
		fs.closeSync(fd);
	}
}

const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const curl = ["curl", "-q", "-fsSL", "--proto", "=https", "--proto-redir", "=https", "--connect-timeout", "15"];

function reconcileImage(binary: string) {
	try {
		run([binary, "containers", "status"]);
	} catch {
		try {
			run([binary, "containers", "build"]);
		} catch (err) {
			console.warn(
				`Warning: CLI is current but the agent image could not be rebuilt: ${err}. Retry: pistick containers build`,
			);
		}
	}
}

export async function update() {
	await withReleaseLock(false, () => {
		const repo = "Riddlerrr/pi-stick";
		const metadata = JSON.parse(
			output([...curl, "--max-time", "60", `https://api.github.com/repos/${repo}/releases/latest`]),
		);
		const tag: unknown = metadata.tag_name;
		if (
			metadata.draft !== false ||
			metadata.prerelease !== false ||
			typeof tag !== "string" ||
			!tag.startsWith("v") ||
			!stable.test(tag.slice(1)) ||
			!stable.test(pkg.version)
		)
			throw Error("Expected a stable pi-stick release tagged vMAJOR.MINOR.PATCH");
		const version = tag.slice(1);
		const before = pkg.version.split(".").map(BigInt);
		const after = version.split(".").map(BigInt);
		const changed = before.findIndex((part, i) => part !== after[i]);
		const binary = join(current, "pistick");
		if (changed === -1 || before[changed] > after[changed]) {
			console.log(`pi-stick ${pkg.version}: no newer stable release.`);
		} else {
			if (activeRunIds().length) throw Error("Wait for active task runs to finish before updating.");
			const name = `pi-stick-linux-${process.arch}.tar.gz`;
			const digest = metadata.assets?.find((asset: { name: string }) => asset.name === name)?.digest;
			if (typeof digest !== "string" || !/^sha256:[0-9a-f]{64}$/.test(digest))
				throw Error(`Missing SHA-256 digest for ${name}`);
			const stage = fs.mkdtempSync(join(releases, ".update-"));
			try {
				const archive = join(stage, name);
				run([
					...curl,
					"--max-time",
					"600",
					`https://github.com/${repo}/releases/download/${tag}/${name}`,
					"-o",
					archive,
				]);
				if (command(["sha256sum", name], { cwd: stage }).toString().split(" ")[0] !== digest.slice(7))
					throw Error("Release digest mismatch");
				run(["tar", "-xzf", archive, "-C", stage, "--no-same-owner", "pi-stick/pistick", "pi-stick/share"]);
				const release = join(stage, "pi-stick");
				if (
					output([join(release, "pistick"), "version"]) !== version ||
					JSON.parse(fs.readFileSync(join(release, "share/package.json"), "utf8")).version !== version
				)
					throw Error("Downloaded CLI or assets do not match the release tag");
				fs.symlinkSync(`releases/${version}`, join(stage, "current"));
				const dest = join(releases, version);
				// An interrupted update may have installed this directory without switching current.
				const existing = fs.lstatSync(dest, { throwIfNoEntry: false });
				if (existing) {
					if (!existing.isDirectory()) throw Error(`Unexpected release path: ${dest}`);
					run(["diff", "-qr", "--no-dereference", "--", release, dest]);
					if (output([join(dest, "pistick"), "version"]) !== version)
						throw Error("Existing release version mismatch");
				} else fs.renameSync(release, dest);
				fs.renameSync(join(stage, "current"), current);
			} finally {
				fs.rmSync(stage, { recursive: true, force: true });
			}
			console.log(`Updated pi-stick: ${pkg.version} → ${version}`);
		}
		reconcileImage(binary);
	});
}
