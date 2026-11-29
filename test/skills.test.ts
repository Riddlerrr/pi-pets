import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { readActionSnapshot } from "../src/action-snapshot.ts";
import { agentInstructions, finalizeSkills, pinOperatorSkills, readSkills } from "../src/skills.ts";
import { digest, treeHash } from "../src/snapshot-tree.ts";

function fixture(t: TestContext) {
	const run = fs.mkdtempSync(join(tmpdir(), "pi-stick-skills-"));
	t.after(() => fs.rmSync(run, { recursive: true, force: true }));
	const snapshot = join(run, "action-snapshot");
	fs.mkdirSync(snapshot);
	const home = join(run, "home"),
		project = join(run, "project"),
		repo = join(project, "repo");
	fs.mkdirSync(repo, { recursive: true });
	const git = (...args: string[]) =>
		execFileSync("git", ["-C", repo, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.org", ...args], {
			encoding: "utf8",
		}).trim();
	git("init", "-q");
	const bundle = (base: string, name: string, desc = name, extra = "") => {
		const dir = join(base, "skills", name);
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${desc}\n${extra}---\nunique-body`);
		return dir;
	};
	return { run, snapshot, home, project, repo, git, bundle };
}

test("run skills use the selected commit and the highest-priority whole bundle", (t) => {
	const { run, snapshot, home, project, repo, git, bundle } = fixture(t);
	for (const [base, desc] of [
		[home, "global"],
		[project, "project"],
		[join(snapshot, "action"), "action"],
		[join(repo, ".pi"), "repo"],
	])
		bundle(base, "review", desc);
	fs.writeFileSync(join(home, "skills/review/not-in-action"), "no");
	bundle(home, "other");
	bundle(project, "other");
	bundle(home, "global-only");
	const pi = join(repo, ".pi"),
		agents = join(repo, ".agents");
	bundle(agents, "db", "lower priority");
	const db = bundle(pi, "db", ">-\n  Check the\n  old schema.");
	fs.mkdirSync(join(db, "scripts"));
	fs.writeFileSync(join(db, "scripts/run"), "old script", { mode: 0o755 });
	bundle(agents, "api");
	bundle(agents, "hidden", "explicit only", "disable-model-invocation: true\n");
	const bad = bundle(pi, "linked");
	fs.symlinkSync("/etc/passwd", join(bad, "data"));
	bundle(pi, "invalid", "");
	fs.writeFileSync(join(bundle(pi, "oversize"), "SKILL.md"), "x".repeat(128 * 1024 + 1));
	bundle(repo, "host-skill");
	git("add", ".");
	git("commit", "-qm", "old");
	const old = git("rev-parse", "HEAD");
	bundle(pi, "db", "new description");
	fs.writeFileSync(join(db, "scripts/run"), "new script");
	git("add", ".");
	git("commit", "-qm", "new");
	const current = git("rev-parse", "HEAD");
	bundle(pi, "untracked");
	const pinned = pinOperatorSkills(snapshot, project, home, true);
	fs.rmSync(join(home, "skills"), { recursive: true });
	const digest = finalizeSkills(run, repo, old, pinned);
	const { catalog, diagnostics } = readSkills(run, digest);
	assert.ok(diagnostics?.some((d) => d.path === ".pi/skills/invalid/SKILL.md" && d.reason === "missing description"));
	for (const path of ["global:skills/review/SKILL.md", ".pi/skills/review/SKILL.md"])
		assert.ok(diagnostics?.some((d) => d.path === path && d.winner === "action:skills/review/SKILL.md"));
	const text = JSON.stringify(catalog);
	assert.deepEqual(
		catalog.filter((e) => !e.hidden).map((e) => [e.name, e.source]),
		[
			["api", ".agents/skills"],
			["db", ".pi/skills"],
			["global-only", "global"],
			["other", "project"],
			["review", "action"],
		],
	);
	assert.match(text, /Check the old schema/);
	assert.doesNotMatch(text, /unique-body/);
	const mounted = join(run, "skill-snapshot/skills");
	assert.ok(!fs.existsSync(join(mounted, "review/not-in-action")));
	assert.ok(!fs.existsSync(join(mounted, "linked")));
	const script = join(mounted, "db/scripts/run");
	assert.equal(fs.readFileSync(script, "utf8"), "old script");
	fs.accessSync(script, fs.constants.X_OK);
	fs.chmodSync(script, 0o700);
	fs.writeFileSync(script, "tampered");
	assert.throws(() => readSkills(run, digest), /checksum mismatch/);
	assert.match(JSON.stringify(readSkills(run, finalizeSkills(run, repo, current, pinned))), /new description/);
	assert.doesNotMatch(
		JSON.stringify(readSkills(run, finalizeSkills(run, repo, current, { ...pinned, repoSkills: false }))),
		/\.pi\/skills|\.agents\/skills/,
	);
});

test("operator catalogs and collision diagnostics are pinned in name order within each source", (t) => {
	const { snapshot, project, home, bundle } = fixture(t);
	for (const base of [project, home]) {
		for (const name of ["zebra", "a2", "a-2"]) bundle(base, name);
	}
	bundle(home, "alpha");
	const { catalog, diagnostics } = pinOperatorSkills(snapshot, project, home, false);
	assert.deepEqual(
		catalog.map((e) => e.name),
		["a-2", "a2", "zebra", "alpha"],
	);
	assert.deepEqual(
		diagnostics?.map((d) => d.path),
		["a-2", "a2", "zebra"].map((name) => `global:skills/${name}/SKILL.md`),
	);
});

test("invalid repository names produce one safe diagnostic per SKILL.md and no bundle", (t) => {
	const { run, snapshot, project, home, repo, bundle, git } = fixture(t);
	const base = join(repo, ".agents");
	for (const name of ["db_review", "DB-Review", "unsafe\nname"]) {
		fs.writeFileSync(join(bundle(base, name), "reference.txt"), "reference");
	}
	const nested = join(base, "skills/Not-A-Bundle/nested");
	fs.mkdirSync(nested, { recursive: true });
	fs.writeFileSync(join(nested, "SKILL.md"), "not a skill");
	git("add", ".");
	git("commit", "-qm", "invalid names");
	const pinned = pinOperatorSkills(snapshot, project, home, true);
	const { catalog, diagnostics } = readSkills(run, finalizeSkills(run, repo, git("rev-parse", "HEAD"), pinned));
	assert.deepEqual(catalog, []);
	assert.deepEqual(
		diagnostics?.map((d) => [d.path, d.reason]).sort(),
		["<invalid name>", "DB-Review", "db_review"].map((name) => [
			`.agents/skills/${name}/SKILL.md`,
			"invalid skill directory name",
		]),
	);
	assert.deepEqual(fs.readdirSync(join(run, "skill-snapshot/skills")), []);
});

test("frontmatter accepts a BOM, common newlines and an omitted name, but not a mismatched name", (t) => {
	const { run, snapshot, home, project, bundle } = fixture(t);
	for (const [name, newline] of [
		["unix", "\n"],
		["dos", "\r\n"],
		["mac", "\r"],
	]) {
		const dir = bundle(home, name);
		fs.writeFileSync(
			join(dir, "SKILL.md"),
			["\uFEFF---", "description: >-", "  Review", "  changes.", "---", "body"].join(newline),
		);
	}
	const pin = () => pinOperatorSkills(snapshot, project, home, false);
	const bad = bundle(home, "mismatch");
	fs.writeFileSync(join(bad, "SKILL.md"), "---\nname: other\ndescription: ok\n---\n");
	assert.throws(pin, /mismatched skill name/);
	fs.rmSync(join(snapshot, "skills"), { recursive: true });
	fs.rmSync(bad, { recursive: true });
	assert.deepEqual(
		readSkills(run, finalizeSkills(run, "", "", pin())).catalog.map((e) => [e.name, e.description]),
		[
			["dos", "Review changes."],
			["mac", "Review changes."],
			["unix", "Review changes."],
		],
	);
});

test("frontmatter folds wrapped plain descriptions and validates single quotes", (t) => {
	const { snapshot, home, project, bundle } = fixture(t);
	const pin = () => pinOperatorSkills(snapshot, project, home, false);
	for (const bad of ["'unterminated", "'", "'unescaped ' quote'"]) {
		bundle(home, "review", bad);
		assert.throws(pin, /invalid quoted description/);
		fs.rmSync(join(snapshot, "skills"), { recursive: true });
	}
	bundle(home, "review", "Review SQL migrations\n  for locking risks.", "disable-model-invocation: true\n");
	bundle(home, "next", "\n  Review SQL migrations.");
	bundle(home, "quote", "'Don''t skip indexes.'");
	assert.deepEqual(Object.fromEntries(pin().catalog.map((e) => [e.name, e.description])), {
		review: "Review SQL migrations for locking risks.",
		next: "Review SQL migrations.",
		quote: "Don't skip indexes.",
	});
});

test("required instructions use only pinned bodies, in agent order, within the per-agent budget", (t) => {
	const { run, snapshot, home, project, bundle } = fixture(t);
	const a = bundle(home, "one", "metadata-only");
	const b = bundle(home, "two", "metadata-only", "disable-model-invocation: true\n");
	fs.appendFileSync(join(a, "SKILL.md"), " FIRST BODY");
	fs.appendFileSync(join(b, "SKILL.md"), " SECOND BODY");
	const empty = bundle(home, "empty");
	fs.writeFileSync(join(empty, "SKILL.md"), "---\ndescription: empty fixture\n---\n");
	for (const name of ["large-a", "large-b"])
		fs.appendFileSync(join(bundle(home, name), "SKILL.md"), "x".repeat(65536));
	const pinned = pinOperatorSkills(snapshot, project, home, false);
	const { catalog } = readSkills(run, finalizeSkills(run, "", "", pinned));
	fs.rmSync(join(home, "skills"), { recursive: true });
	const instructions = (requiredSkills?: string[]) =>
		agentInstructions(
			{ name: "reviewer", instructions: "Action policy.", requiredSkills },
			catalog,
			join(run, "skill-snapshot/skills"),
		);
	assert.equal(instructions(), "Action policy.");
	const text = instructions(["two", "one"]);
	assert.match(text, /^Action policy\.[\s\S]*\/skills\/two[\s\S]*SECOND BODY[\s\S]*FIRST BODY/);
	assert.doesNotMatch(text, /metadata-only|disable-model-invocation/);
	assert.throws(() => instructions(["empty"]), /no instructions/);
	assert.throws(() => instructions(["large-a", "large-b"]), /128 KiB/);
});

test("a pre-skills action snapshot needs no skill tree or migration", (t) => {
	const { run, snapshot } = fixture(t);
	const action = join(snapshot, "action");
	fs.mkdirSync(action);
	const original = JSON.stringify({ version: 2, hooks: {}, treeHash: treeHash(action) });
	fs.writeFileSync(join(snapshot, "definition.json"), original);
	assert.equal(readActionSnapshot(run, digest(original)).skills, undefined);
});

test("malformed operator bundles fail with the source path; linked roots cannot import host files", (t) => {
	const { snapshot, home, project, bundle } = fixture(t);
	bundle(home, "bad", "");
	const pin = () => pinOperatorSkills(snapshot, project, home, true);
	assert.throws(pin, /bad\/SKILL.md: missing description/);
	fs.rmSync(join(snapshot, "skills"), { recursive: true });
	fs.symlinkSync(join(home, "skills"), join(project, "skills"));
	assert.throws(pin, /Expected a skills directory/);
});
