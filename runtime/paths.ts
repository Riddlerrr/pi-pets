import * as fs from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

export const CONTAINER_REPO_DIR = "/workspace/repo";
export const WORKSPACE_DIR = process.env.PI_PETS_WORKSPACE_DIR ?? CONTAINER_REPO_DIR;
export const SCRATCH_DIR = process.env.PI_PETS_SCRATCH_DIR ?? "/scratch";
const readOnlyMounts = [
	["/context", process.env.PI_PETS_CONTEXT_DIR ?? "/context"],
	["/skills", process.env.PI_PETS_SKILLS_DIR ?? "/skills"],
] as const;

export interface AgentContext {
	name: string;
	label: string;
	mode: "read-only" | "read-write";
	scratchDir: string;
}

function canonicalBase(dir: string): string {
	return fs.existsSync(dir) ? fs.realpathSync(dir) : resolve(dir);
}

function nearestExistingRealpath(target: string): string {
	let cur = target;
	const tail: string[] = [];
	while (!fs.existsSync(cur)) {
		const parent = dirname(cur);
		if (parent === cur) break;
		tail.unshift(cur.slice(parent.length + (parent.endsWith("/") ? 0 : 1)));
		cur = parent;
	}
	const real = fs.existsSync(cur) ? fs.realpathSync(cur) : cur;
	return tail.length ? join(real, ...tail) : real;
}

export function createPathResolver(onDenied?: (agent: AgentContext, message: string) => void) {
	// Resolve only the mount parent so a replacement symlink cannot redefine the workspace boundary.
	const workspaceRoot = join(canonicalBase(dirname(WORKSPACE_DIR)), basename(WORKSPACE_DIR));
	if (!fs.lstatSync(workspaceRoot, { throwIfNoEntry: false })?.isDirectory())
		throw Error(`Expected a real checkout directory at ${WORKSPACE_DIR}`);

	return function resolveAgentPath(rawPath: string, agentCtx: AgentContext, forWrite: boolean): string {
		function deny(reason: string, summary = reason): never {
			onDenied?.(agentCtx, `File ${forWrite ? "write" : "read"} denied: ${summary}`);
			throw Error(reason);
		}
		function assertWithin(target: string, root: string, label: string): string {
			const resolved = nearestExistingRealpath(target);
			const rel = relative(root, resolved);
			if (rel.startsWith("..") || isAbsolute(rel)) deny(`Path escapes allowed ${label} directory`);
			return resolved;
		}
		if (!rawPath || rawPath.includes("\0") || rawPath.length > 2048) throw Error("Invalid path");
		for (const [mount, dir] of readOnlyMounts) {
			if (rawPath !== mount && !rawPath.startsWith(`${mount}/`)) continue;
			if (forWrite) deny(`${mount} is read-only`);
			return assertWithin(resolve(dir, rawPath.slice(mount.length + 1)), canonicalBase(dir), mount.slice(1));
		}
		if (rawPath === "/scratch" || rawPath.startsWith("/scratch/")) {
			const sub = rawPath === "/scratch" ? "" : rawPath.slice("/scratch/".length);
			const candidate = resolve(SCRATCH_DIR, sub);
			if (forWrite) {
				fs.mkdirSync(agentCtx.scratchDir, { recursive: true });
				return assertWithin(
					candidate,
					join(canonicalBase(SCRATCH_DIR), agentCtx.name),
					`agent scratch (/scratch/${agentCtx.name})`,
				);
			}
			return assertWithin(candidate, canonicalBase(SCRATCH_DIR), "scratch");
		}
		const prefix = `${CONTAINER_REPO_DIR}/`;
		const sub =
			rawPath === CONTAINER_REPO_DIR ? "" : rawPath.startsWith(prefix) ? rawPath.slice(prefix.length) : rawPath;
		if (isAbsolute(sub)) deny(`Absolute paths must be under ${CONTAINER_REPO_DIR}, /scratch, /context, or /skills`);
		if (forWrite && agentCtx.mode === "read-only") {
			deny(
				`Write/edit in ${CONTAINER_REPO_DIR} is disabled in read-only mode. Write temporary files under /scratch/${agentCtx.name} instead.`,
				`repository is read-only; use /scratch/${agentCtx.name}`,
			);
		}
		return assertWithin(resolve(workspaceRoot, sub), workspaceRoot, "workspace");
	};
}
