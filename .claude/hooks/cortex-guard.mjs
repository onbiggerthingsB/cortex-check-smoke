#!/usr/bin/env node
// CORTEX guard for Claude Code: a PreToolUse hook written by the CORTEX rules pack (onbiggerthingsB/cortex-check). Before a
// Bash install or an edit of a package.json runs, it checks the npm dependencies that call adds or changes with
// CORTEX, and blocks the call (exit 2) when one is retired, has a failing advisory or conflicts with this project's
// requirements. It sends only package names as declared, sendable versions and the requirement flags below, never
// this project's own workspace package names nor a package in a scope an .npmrc or Yarn classic .yarnrc sends to
// another registry (npm's default global config ($PREFIX/etc/npmrc), Yarn classic's $PREFIX/etc/yarnrc and the
// .npmrc and .yarnrc it reads above the Git top level or more than 10 folders up, pnpm's global rc, a global
// registry= override, Yarn Berry's npmScopes, Bun's bunfig.toml scopes and scope registries set by environment
// variables other than the two config-file ones are not read, and folder changes it can't see (sourced scripts,
// shell functions and aliases) are not followed; a folder or config file the command names that can't be
// resolved, a line that runs eval and a CDPATH change before a cd withhold every scoped name); if CORTEX can't be
// reached it lets the call through. A blocked call's reason goes to stderr (exit 2). When it lets a call through,
// its notes and then its cautions go to Claude as one JSON object on stdout (hookSpecificOutput.additionalContext,
// at most 8,000 characters, the cautions cut first) with no permissionDecision, so your permission prompts are
// unchanged.
// Not checked: a package.json written any other way, such as a heredoc (cat > package.json), sed -i, a script or
// an editor outside Claude Code.
// Below: this project's settings, then lib/versions.mjs and lib/guard.mjs of onbiggerthingsB/cortex-check.
// CORTEX_API_URL, when set to an http(s) address, replaces the origin.

const CORTEX_SETTINGS = {
  origin: "https://pomfret-coding-index.vercel.app",
  requirements: {},
};

// ---- lib/versions.mjs ----
/**
 * What may leave the device for one declared dependency (rulings D2, R3 and R4): a dependency-free port of the CORTEX
 * site's lib/npm-versions.ts `versionToSend`, `isSendableVersion`, `declarationToSend` and `isNpmName`.
 * A version is sent only when the site reads it as `latest`, one exact version or a range (build metadata dropped,
 * whitespace collapsed), or as a dist-tag on the short SENDABLE_TAGS list. Any other dist-tag word, a prerelease or
 * build part on a partial or wildcard version, or a prerelease over MAX_PRERELEASE_LENGTH characters sends the package
 * name alone. Paths (`./`, `../`, `~/`, `/`, `\`), `file:`, `link:`, `workspace:`, `portal:`, `patch:`, `catalog:`, Git or
 * URL specs, local tarballs and anything unreadable send nothing. An `npm:` alias sends its target name, with the
 * target's version only when that version may be sent.
 * tests/version-privacy.test.mts holds these to tests/fixtures/version-privacy-cases.json and to the site, so keep them
 * identical. They are small and pure so the generated agent hook can embed this module.
 */

const NPM_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

/** Whether the text is a valid npm package name: 1 to 214 characters, lower case, URL-safe, no leading "." or "_", optional "@scope/". */
export function isNpmName(name) {
  return typeof name === "string" && name.length >= 1 && name.length <= 214 && NPM_NAME.test(name);
}

/** The dist-tags a declared version may be sent as (ruling R3). Any other word sends the package name alone. */
export const SENDABLE_TAGS = Object.freeze([
  "latest", "next", "canary", "beta", "alpha", "rc", "experimental", "insiders", "nightly", "stable", "lts", "dev", "preview", "edge",
]);
/** The longest prerelease part a sent version may carry (ruling R4); a longer one sends the package name alone. */
export const MAX_PRERELEASE_LENGTH = 32;

const UNSUPPORTED = /^(?:file:|link:|workspace:|git\+|git:|github:|https?:|npm:)/i;
const OWNER_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const TARBALL = /\.(?:tgz|tar\.gz|tar)$/i;
const WILDCARD = /^[xX*]$/;
const FULL = /^[=v]*(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const PARTIAL = /^[=v]*([0-9xX*]+)(?:\.([0-9xX*]+))?(?:\.([0-9xX*]+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const OPERATOR = /^(?:>=|<=|>|<|\^|~|=)?/;
const TAG = /^[A-Za-z][A-Za-z0-9._-]*$/;
const COMPARATOR = /^[=v]*([0-9xX*]+)(?:\.([0-9xX*]+))?(?:\.([0-9xX*]+))?(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/;

const at = (major, minor, patch) => ({ major, minor, patch });

function comparePre(a, b) {
  const left = a.split(".");
  const right = b.split(".");
  for (let i = 0; i < Math.min(left.length, right.length); i += 1) {
    const x = left[i];
    const y = right[i];
    if (x === y) continue;
    const xNumber = /^\d+$/.test(x);
    const yNumber = /^\d+$/.test(y);
    if (xNumber && yNumber) return Number(x) < Number(y) ? -1 : 1;
    if (xNumber) return -1;
    if (yNumber) return 1;
    return x < y ? -1 : 1;
  }
  return Math.sign(left.length - right.length);
}

function compareVersions(a, b) {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  if (a.pre === undefined && b.pre === undefined) return 0;
  if (a.pre === undefined) return 1;
  if (b.pre === undefined) return -1;
  return comparePre(a.pre, b.pre);
}

/** "3", "3.1", "3.1.x", "3.*" or "3.1.2": what is given, up to the first wildcard; "any" for a bare wildcard. */
function readPartial(text) {
  const match = PARTIAL.exec(text);
  if (!match) return undefined;
  const numbers = [];
  let seenWildcard = false;
  for (const part of match.slice(1, 4)) {
    if (part === undefined) continue;
    if (WILDCARD.test(part)) seenWildcard = true;
    else if (/^\d+$/.test(part) && !seenWildcard) numbers.push(Number(part));
    else return undefined;
  }
  if (numbers.length === 0) return "any";
  const [major, minor = 0, patch = 0] = numbers;
  const partial = { level: numbers.length, major, minor, patch };
  if (match[4] && numbers.length === 3) partial.pre = match[4];
  return partial;
}

function nextAfter(p) {
  if (p.level === 1) return at(p.major + 1, 0, 0);
  if (p.level === 2) return at(p.major, p.minor + 1, 0);
  return at(p.major, p.minor, p.patch + 1);
}

function spanOf(operator, p) {
  if (p === "any") return {};
  const zero = at(p.major, p.minor, p.patch);
  if (p.pre) zero.pre = p.pre;
  switch (operator) {
    case "":
    case "=":
      return { low: zero, high: nextAfter(p) };
    case "^":
      if (p.major > 0 || p.level === 1) return { low: zero, high: at(p.major + 1, 0, 0) };
      if (p.minor > 0 || p.level === 2) return { low: zero, high: at(0, p.minor + 1, 0) };
      return { low: zero, high: at(0, 0, p.patch + 1) };
    case "~":
      return { low: zero, high: p.level === 1 ? at(p.major + 1, 0, 0) : at(p.major, p.minor + 1, 0) };
    case ">=":
      return { low: zero };
    case ">":
      return { low: nextAfter(p) };
    case "<":
      return { high: zero };
    case "<=":
      return { high: nextAfter(p) };
    default:
      return {};
  }
}

/** Whether one group of comparators joined by spaces reads as a non-empty stretch of versions. */
function readsAlternative(text) {
  const parts = text.replace(/(>=|<=|>|<|\^|~|=)\s+/g, "$1").trim().split(/\s+/);
  let low;
  let high;
  for (const part of parts) {
    const operator = OPERATOR.exec(part)[0];
    const partial = readPartial(part.slice(operator.length));
    if (partial === undefined) return false;
    const span = spanOf(operator, partial);
    if (span.low && (!low || compareVersions(span.low, low) > 0)) low = span.low;
    if (span.high && (!high || compareVersions(span.high, high) < 0)) high = span.high;
  }
  return !(low && high && compareVersions(low, high) >= 0);
}

const readsRange = text => text.split("||").every(alternative => alternative.trim() !== "" && readsAlternative(alternative));

/** The kind the site's readVersionAsk gives a trimmed spec, with exact, within and range read together as "readable". */
function readKind(text) {
  if (text === "" || text === "latest") return "latest";
  if (UNSUPPORTED.test(text) || OWNER_REPO.test(text)) return "unsupported";
  if (WILDCARD.test(text) || FULL.test(text) || readsRange(text)) return "readable";
  return TAG.test(text) ? "tag" : "unreadable";
}

/** Whether a readable spec has a part CORTEX does not send: -pre or +build on a partial or wildcard version, or a long prerelease. */
function withholdsPart(text) {
  for (const alternative of text.split("||")) {
    for (const part of alternative.replace(/(>=|<=|>|<|\^|~|=)\s+/g, "$1").trim().split(/\s+/)) {
      const match = COMPARATOR.exec(part.replace(/^(?:>=|<=|>|<|\^|~|=)/, ""));
      if (!match) return true;
      const [, major, minor, patch, pre, build] = match;
      const full = [major, minor, patch].every(number => number !== undefined && /^\d+$/.test(number));
      if ((pre !== undefined || build !== undefined) && !full) return true;
      if (pre !== undefined && pre.length > MAX_PRERELEASE_LENGTH) return true;
    }
  }
  return false;
}

/**
 * What may leave the device for a declared version: `{ send: "version", version }` (tidied), `{ send: "name" }` (the
 * package name alone) or `{ send: "nothing" }`, exactly as the site's versionToSend decides.
 */
export function versionToSend(spec) {
  if (typeof spec !== "string") return { send: "nothing" };
  const text = spec.trim().replace(/\s+/g, " ");
  if (text === "") return { send: "name" };
  if (TARBALL.test(text)) return { send: "nothing" };
  switch (readKind(text)) {
    case "latest":
      return { send: "version", version: "latest" };
    case "tag":
      return SENDABLE_TAGS.includes(text) ? { send: "version", version: text } : { send: "name" };
    case "readable":
      return withholdsPart(text) ? { send: "name" } : { send: "version", version: text.replace(/\+[0-9A-Za-z.-]+/g, "") };
    default:
      return { send: "nothing" };
  }
}

/** Whether a declared version may be sent as it is tidied by versionToSend. */
export function isSendableVersion(spec) {
  return versionToSend(spec).send === "version";
}

/**
 * What may leave the device for one declaration: `{ name, version }`, `{ name }` (the name alone), or undefined for
 * nothing. An `npm:` alias gives its target's name, with the target's version only when versionToSend sends it.
 */
export function declarationToSend(name, spec) {
  if (!isNpmName(name) || typeof spec !== "string") return undefined;
  const text = spec.trim();
  const alias = text.startsWith("npm:");
  let target = name;
  let version = text;
  if (alias) {
    const rest = text.slice(4);
    const at = rest.lastIndexOf("@");
    target = at > 0 ? rest.slice(0, at) : rest;
    version = at > 0 ? rest.slice(at + 1) : "";
  }
  if (!isNpmName(target)) return undefined;
  const sent = versionToSend(version);
  if (sent.send === "version") return { name: target, version: sent.version };
  if (sent.send === "name" || alias) return { name: target };
  return undefined;
}

// ---- lib/guard.mjs ----
/**
 * The CORTEX guard for Claude Code (ruling D6): a PreToolUse hook that checks only the npm dependencies a tool call
 * adds or changes. rules-pack.mjs writes it into a project as .claude/hooks/cortex-guard.mjs, after this project's
 * settings and the whole of versions.mjs, so the file runs on its own with Node and no packages.
 *
 * - Bash: each command of the line (split on |, &&, ||, ;, & and new lines, never inside quotes) that runs npm, pnpm,
 *   yarn or bun to add packages, or `npm pkg set <map>.<name>=<spec>`, read past wrappers (sudo, time, env,
 *   NAME=value) and past flags and their values. Quoted text (a commit message, an echo) is never read as a command.
 * - Write, Edit and MultiEdit on a package.json: the file on disk, the tool's change applied to it, both parsed, and
 *   the declarations in the four dependency maps whose spec the change adds or changes. Nothing else is read.
 * - Not seen: a package.json written any other way (a heredoc, `sed -i`, a script or an editor outside Claude Code).
 * - What leaves the device: for each declaration, what declarationToSend (versions.mjs) allows: name@version, the
 *   npm page of the name alone, or nothing. Never a path, a script, another field or a secret, and never the name of
 *   one of the project's own workspace packages (from package.json `workspaces` and pnpm-workspace.yaml, in the
 *   project's folder and the folders above it up to the Git top level, at most 10 levels up), declared or as an
 *   alias's target; those names are read on this device only.
 * - Also withheld: a package in a private-registry scope, one that npm or Yarn config maps to a host other than the
 *   public npm registries: `@scope:registry=<url>` in an .npmrc, or `"@scope:registry" "<url>"` in Yarn classic's
 *   .yarnrc (a value that does not parse, or has ${VAR}, `;` or `#` in it, counts as private). Read on this device and
 *   unioned: the .npmrc and .yarnrc in the project's folder, the event's folder, the edited manifest's folder and each
 *   folder a command names (cd, pushd, --prefix, --dir, --cwd, --chdir, -C, sudo's -D), and in every folder above them
 *   up to the Git top level or 10 levels up, whichever comes first; the user's .npmrc (NPM_CONFIG_USERCONFIG, else
 *   ~/.npmrc) and ~/.yarnrc; the global config NPM_CONFIG_GLOBALCONFIG names; and a command's own --userconfig,
 *   --globalconfig, --use-yarnrc, --@scope:registry=<url> and NPM_CONFIG_USERCONFIG= / NPM_CONFIG_GLOBALCONFIG= set on
 *   the line. Chained cd/pushd are followed in order, also behind shell keywords (if, then, do, {, ! …), assignments
 *   and builtin/command, and ~, $HOME and $CLAUDE_PROJECT_DIR are expanded. The shell may be in any folder the line has
 *   been in (a cd inside a subshell, a popd), so a relative folder or file argument, $PWD and
 *   `$(git rev-parse --show-toplevel)` (the nearest folder above with a .git) are resolved from each of them and from
 *   each folder a folder flag names, and all are read; past 64 such folders the argument is unknown. Nothing about such
 *   a package is sent, and a note names the scope. When a folder or file the command names can't be resolved (`cd -`,
 *   a bare cd, a cd to a bare relative name with CDPATH set or changed on the line, an unknown $VAR, an empty value, a
 *   value a substitution or a backtick gives, a glob), or the line runs `eval`, every scoped name in the call is
 *   withheld, with a note. Not covered: folder changes the hook can't see (sourced scripts, shell functions and
 *   aliases), npm's default global config ($PREFIX/etc/npmrc), Yarn classic's $PREFIX/etc/yarnrc and the .npmrc and
 *   .yarnrc it reads in folders above the Git top level (it looks up to /) or more than 10 levels up, pnpm's global
 *   rc, a global `registry=` override (unscoped names are still sent), Yarn Berry's .yarnrc.yml npmScopes, Bun's
 *   bunfig.toml [install.scopes] and scope registries set by environment variables other than the two config-file
 *   ones.
 * - Exit 2, with CORTEX's evidence on stderr, when a checked package fails. Otherwise exit 0: the change's cautions
 *   ("CORTEX cautions for this change: …") and notes, including when the guard can't read the event, the manifest or
 *   CORTEX's answer, or can't reach CORTEX (it fails open), go to Claude as one JSON object on stdout,
 *   `{"hookSpecificOutput":{"hookEventName":"PreToolUse","additionalContext":"…"}}`, at most 8,000 characters, the
 *   notes first, so a long list of cautions is what gets cut. It has
 *   no permissionDecision, so Claude Code's own permission prompts are unchanged; stderr stays empty, and with nothing
 *   to say nothing is printed.
 */
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const GUARD_DEPENDENCY_MAPS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
/** At most this many tools per request, as POST /api/stack-check allows. */
export const GUARD_BATCH_SIZE = 20;
/** The longest tool the API takes; a longer name@version is sent as the name's npm page. */
export const GUARD_TOOL_LENGTH = 240;
/** How long all of a check's requests may take together; the hook's own timeout in settings.json is 15 seconds. */
const GUARD_DEADLINE_MS = 10_000;
const GUARD_NOTE = "[cortex-guard] ";
/** How many folders the workspace walk may list or visit, so a huge tree can't hold the hook past its timeout. */
const GUARD_WORKSPACE_WALK_LIMIT = 20_000;
/** The most text the hook gives Claude for one call; Claude Code moves text over 10,000 characters to a file. */
export const GUARD_CONTEXT_LIMIT = 8_000;

/**
 * `lines` joined, cut at a whole line to at most `limit` characters, ending with "(n more not shown)" when lines are
 * left out. The first lines are the ones kept, so a caller puts what must reach Claude first.
 */
function capLines(lines, limit = GUARD_CONTEXT_LIMIT) {
  const whole = lines.join("\n");
  if (whole.length <= limit) return whole;
  // A single line is cut itself, ending with "…": no line is left out, so there is no tail.
  if (lines.length === 1) return lines[0].slice(0, limit - 1) + "…";
  // Room for the widest tail it could need.
  const room = limit - `\n(${lines.length} more not shown)`.length;
  const shown = [];
  let length = 0;
  for (const line of lines) {
    const next = length + (shown.length ? 1 : 0) + line.length;
    if (next > room) break;
    shown.push(line);
    length = next;
  }
  // A first line longer than the whole budget is cut itself, so the start of what follows is never lost.
  if (!shown.length) shown.push(lines[0].slice(0, Math.max(0, room - 1)) + "…");
  return `${shown.join("\n")}\n(${lines.length - shown.length} more not shown)`;
}

/**
 * The outcome of a call the hook lets through (exit 0). Its lines (cautions and notes) go to Claude: on stdout, as the
 * one JSON object a PreToolUse hook gives the model next to the tool's result, `hookSpecificOutput.additionalContext`,
 * with no `permissionDecision`, so Claude Code's own permission flow is unchanged. Nothing goes to stderr, and with no
 * lines nothing is printed at all.
 */
export function letThrough(lines = []) {
  if (!lines.length) return { exitCode: 0, stdout: "", stderr: "" };
  const additionalContext = capLines(lines);
  return { exitCode: 0, stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext } }), stderr: "" };
}

/** The outcome of a call the hook blocks (exit 2): the reason on stderr, which Claude Code gives the model. */
function block(text) {
  return { exitCode: 2, stdout: "", stderr: text };
}

/** Package managers, the subcommands that add packages, and the flags whose next word is their value. */
const PACKAGE_MANAGERS = {
  npm: {
    adds: ["install", "i", "add", "in", "ins", "inst", "insta", "instal", "isnt", "isnta", "isntal", "isntall", "install-test", "it"],
    values: ["-w", "--workspace", "--prefix", "-C", "--registry", "--tag", "--otp", "--cache", "--userconfig", "--globalconfig",
      "--loglevel", "--omit", "--include", "--save-prefix", "--install-strategy", "--before", "--scope", "--auth-type",
      "--fetch-timeout", "--fetch-retries", "--script-shell", "--cpu", "--os", "--libc", "--location", "--audit-level"],
    booleans: ["-S", "-O", "-P", "-B", "--save-bundle", "--legacy-peer-deps", "--strict-peer-deps", "--legacy-bundling",
      "--global-style", "--install-links", "--prefer-online", "--prefer-dedupe", "--package-lock-only", "--foreground-scripts",
      "--audit", "--fund", "--workspaces", "-ws", "--include-workspace-root", "--bin-links", "--progress", "--unicode",
      "--long", "-l", "-q", "-d", "-dd", "-ddd", "-y", "-h", "-v", "-p", "--parseable", "--timing", "--update-notifier", "--link"],
  },
  pnpm: {
    adds: ["add", "install", "i"],
    values: ["--filter", "-F", "--filter-prod", "-C", "--dir", "--registry", "--reporter", "--loglevel", "--store-dir",
      "--virtual-store-dir", "--modules-dir", "--lockfile-dir", "--config", "--workspace-concurrency", "--node-linker",
      "--network-concurrency", "--child-concurrency", "--fetch-timeout", "--allow-build"],
    booleans: ["-P", "-O", "-w", "--workspace-root", "-r", "--recursive", "--workspace", "--ignore-workspace-root-check",
      "--strict-peer-dependencies", "--shamefully-hoist", "--fix-lockfile", "--lockfile-only", "--resolution-only",
      "--aggregate-output", "--stream", "--parallel", "--use-stderr", "--dangerously-allow-all-builds", "--save-catalog",
      "--ignore-pnpmfile", "--prefer-frozen-lockfile", "--save-workspace-protocol"],
  },
  yarn: {
    adds: ["add"],
    values: ["--cwd", "--registry", "--modules-folder", "--cache-folder", "--global-folder", "--link-folder", "--mutex",
      "--network-timeout", "--use-yarnrc", "--otp"],
    booleans: ["-P", "-O", "-T", "-W", "--tilde", "--ignore-workspace-root-check", "--audit", "--flat", "--ignore-engines",
      "--ignore-optional", "--no-lockfile", "--pure-lockfile", "--non-interactive", "-i", "--interactive", "--cached",
      "--check-files", "--har", "--skip-integrity-check", "--update-checksums", "--focus"],
  },
  bun: {
    adds: ["add", "a", "install", "i"],
    values: ["--cwd", "--registry", "--cache-dir", "--config", "-c", "--backend", "--filter", "-F", "--network-concurrency",
      "--concurrent-scripts", "--omit", "--cpu", "--os"],
    booleans: ["-d", "--development", "-p", "--no-cache", "--no-verify", "--trust", "--no-progress", "--no-summary",
      "--only-missing", "--analyze", "--save-text-lockfile"],
  },
};
/** Flags whose next word is their value for every manager: network and credential settings. */
const COMMON_VALUE_FLAGS = ["--registry", "--proxy", "--https-proxy", "--ca", "--cert", "--key", "--otp"];
/** Flags that take no value, for every manager; each manager adds its own. Any `--no-…` flag takes none either. */
const COMMON_BOOLEAN_FLAGS = ["--save", "--save-dev", "--save-exact", "--save-optional", "--save-peer", "--save-prod", "--no-save",
  "--global", "--force", "--ignore-scripts", "--dev", "--exact", "--frozen-lockfile", "--prefer-offline", "--offline", "--silent",
  "--verbose", "--production", "--prod", "--optional", "--peer", "--dry-run", "--json", "--help", "--version", "--quiet", "--yes",
  "--color", "-D", "-E", "-g", "-f", "-s"];

function isBooleanFlag(manager, flag) {
  if (flag.startsWith("--no-") || COMMON_BOOLEAN_FLAGS.includes(flag) || manager.booleans.includes(flag)) return true;
  // A bundle of short flags (-SE, -dd) takes no value when each of its letters takes none.
  return /^-[A-Za-z]{2,}$/.test(flag) && [...flag.slice(1)].every(letter => isBooleanFlag(manager, "-" + letter));
}

/**
 * Whether a manager's flag takes the next word as its value. A known value flag does, and so does any `--_…` or
 * `--//…` config key (it may hold a credential: `--_authToken`, `--//registry.example/:_auth`). A known boolean flag
 * does not. Any other flag is assumed to take the next word, so an unknown flag's value (`--cafile ca.pem`,
 * `--email me@corp.example`) is never read as a package; the next word stays a word when it is another flag or, before
 * the subcommand, the subcommand itself.
 */
function takesValue(manager, binary, flag, next, beforeSubcommand) {
  if (next === undefined || flag.includes("=")) return false;
  if (manager.values.includes(flag) || COMMON_VALUE_FLAGS.includes(flag) || flag.startsWith("--_") || flag.startsWith("--//")) return true;
  if (isBooleanFlag(manager, flag) || next.startsWith("-")) return false;
  return !(beforeSubcommand
    && (manager.adds.includes(next) || (binary === "npm" && next === "pkg") || (binary === "yarn" && (next === "workspace" || next === "global"))));
}
/**
 * Words that run the command after them: the flags of theirs that take a value, and how many plain words they take
 * before the command (`timeout 60 npm i x`).
 */
const COMMAND_WRAPPERS = {
  sudo: { values: ["-u", "-g", "-h", "-p", "-C", "-D", "-R", "-T", "-U", "-r", "-t", "--user", "--group", "--host", "--prompt",
    "--chdir", "--close-from", "--role", "--type", "--other-user", "--command-timeout"] },
  doas: { values: ["-u", "-C"] },
  time: { values: ["-f", "-o", "--format", "--output"] },
  timeout: { values: ["-s", "--signal", "-k", "--kill-after"], words: 1 },
  env: { values: ["-u", "-C", "-S", "--unset", "--chdir", "--split-string"] },
  command: {},
  exec: { values: ["-a"] },
  nohup: {},
  nice: { values: ["-n", "--adjustment"] },
  corepack: {},
  npx: { values: ["-p", "--package", "-c", "--call", "-w", "--workspace"] },
  "!": {},
  "{": {},
  if: {},
  then: {},
  else: {},
  elif: {},
  do: {},
  while: {},
  until: {},
};
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

/**
 * The simple commands of a shell line, each a list of words with their quotes removed. Text inside quotes never
 * splits a command or starts one; a redirection (`> file`, `2>&1`), a comment and a here-document's body (`<<EOF`,
 * `<<-'EOF'`, up to its delimiter line) are dropped. A command substitution `$(…)`, bare or inside double quotes, is
 * read as commands of its own (its quotes and here-documents apart from the outer ones); arithmetic (`$((…))`,
 * `((…))`) is skipped, so its `<<` is never a here-document.
 */
export function shellCommands(line) {
  return scanCommands(String(line), 0, false).commands;
}

/** The index just past the `))` that closes arithmetic whose `((` ends just before `start`. */
function arithmeticEnd(text, start) {
  let depth = 2;
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")" && (depth -= 1) === 0) return i + 1;
  }
  return text.length;
}

/**
 * The commands of `text` from `start`. When `nested` (the inside of a `$(`), scanning stops at the `)` that closes it;
 * `end` is that `)`'s index, or the text's length.
 */
function scanCommands(text, start, nested) {
  const commands = [];
  let words = [];
  let word = "";
  let started = false;
  /** What the next word is: "" a word, "target" a redirection's file, "heredoc" or "heredoc-tabs" a delimiter. */
  let redirected = "";
  /** Here-documents whose bodies start after the next new line, in order. */
  let heredocs = [];
  /** Open subshell parentheses inside a `$(`, which its closing `)` must not be confused with. */
  let depth = 0;
  const endWord = () => {
    if (started) {
      if (redirected === "heredoc" || redirected === "heredoc-tabs") heredocs.push({ delimiter: word, tabs: redirected === "heredoc-tabs" });
      else if (!redirected) words.push(word);
      redirected = "";
    }
    word = "";
    started = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length) commands.push(words);
    words = [];
    redirected = "";
  };
  /** Skips each pending here-document body from `from`; returns where the text continues. */
  const skipHeredocs = from => {
    let position = from;
    for (const { delimiter, tabs } of heredocs) {
      while (position < text.length) {
        const stop = text.indexOf("\n", position) < 0 ? text.length : text.indexOf("\n", position);
        let lineText = text.slice(position, stop).replace(/\r$/, "");
        if (tabs) lineText = lineText.replace(/^\t+/, "");
        position = stop + 1;
        if (lineText === delimiter) break;
      }
    }
    heredocs = [];
    return position;
  };
  /** Reads a `$(…)` or `$((…))` at `i` (the `$`); returns the index of its last character. */
  const substitution = i => {
    if (text[i + 2] === "(") return arithmeticEnd(text, i + 3) - 1;
    const inner = scanCommands(text, i + 2, true);
    commands.push(...inner.commands);
    return inner.end;
  };
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    if (char === "'") {
      const close = text.indexOf("'", i + 1);
      const stop = close < 0 ? text.length : close;
      word += text.slice(i + 1, stop);
      started = true;
      i = stop;
    } else if (char === '"') {
      started = true;
      for (i += 1; i < text.length && text[i] !== '"'; i += 1) {
        if (text[i] === "\\" && i + 1 < text.length && '"\\$`\n'.includes(text[i + 1])) {
          i += 1;
          if (text[i] !== "\n") word += text[i];
        } else if (text[i] === "$" && text[i + 1] === "(") {
          i = substitution(i);
        } else {
          word += text[i];
        }
      }
    } else if (char === "\\") {
      if (i + 1 < text.length) {
        i += 1;
        if (text[i] !== "\n") {
          word += text[i];
          started = true;
        }
      }
    } else if (char === "$" && text[i + 1] === "(") {
      started = true;
      i = substitution(i);
    } else if (char === "(" && text[i + 1] === "(" && !started) {
      // An arithmetic command, (( x <<= 2 )): no command and no here-document in it.
      endCommand();
      i = arithmeticEnd(text, i + 2) - 1;
    } else if (char === " " || char === "\t" || char === "\r") {
      endWord();
    } else if (char === "#" && !started) {
      const end = text.indexOf("\n", i);
      i = (end < 0 ? text.length : end) - 1;
    } else if (char === ">" || char === "<" || (char === "&" && text[i + 1] === ">")) {
      // A redirection: a file-descriptor number just before it is part of it, and so is the word after it. For a
      // here-document (<< or <<-, not <<<) that word is the delimiter of a body that starts on the next line.
      if (started && /^\d+$/.test(word)) {
        word = "";
        started = false;
      } else {
        endWord();
      }
      const from = i;
      while (i + 1 < text.length && "<>&|".includes(text[i + 1])) i += 1;
      const operator = text.slice(from, i + 1);
      if (operator === "<<" && text[i + 1] === "-") {
        i += 1;
        redirected = "heredoc-tabs";
      } else {
        redirected = operator === "<<" ? "heredoc" : "target";
      }
    } else if (char === "\n") {
      endCommand();
      if (heredocs.length) i = skipHeredocs(i + 1) - 1;
    } else if (char === "(") {
      endCommand();
      if (nested) depth += 1;
    } else if (char === ")") {
      endCommand();
      if (nested) {
        if (depth === 0) return { commands, end: i };
        depth -= 1;
      }
    } else if (";|&`".includes(char)) {
      endCommand();
    } else {
      word += char;
      started = true;
    }
  }
  endCommand();
  return { commands, end: text.length };
}

/**
 * The declarations one command proposes: the package arguments when it adds packages with npm, pnpm, yarn or bun,
 * and the `<map>.<name>=<spec>` pairs of `npm pkg set` for the four dependency maps; [] otherwise.
 */
export function commandDeclarations(words) {
  let i = 0;
  while (i < words.length) {
    const wrapper = Object.hasOwn(COMMAND_WRAPPERS, words[i]) ? COMMAND_WRAPPERS[words[i]] : undefined;
    if (ASSIGNMENT.test(words[i])) {
      i += 1;
    } else if (wrapper) {
      let plainWords = wrapper.words ?? 0;
      for (i += 1; i < words.length; i += 1) {
        const word = words[i];
        if (word === "--") { i += 1; break; }
        if (word.startsWith("-") && word !== "-") {
          if (!word.includes("=") && wrapper.values?.includes(word)) i += 1;
        } else if (plainWords > 0) {
          plainWords -= 1;
        } else {
          break;
        }
      }
    } else {
      break;
    }
  }
  // A path or a pinned version names the same manager: /usr/local/bin/npm, pnpm@9.
  const binary = (words[i] ?? "").split(/[\\/]/).pop().replace(/@.*$/, "");
  const manager = Object.hasOwn(PACKAGE_MANAGERS, binary) ? PACKAGE_MANAGERS[binary] : undefined;
  if (!manager) return [];
  const declarations = [];
  let subcommand;
  let options = true;
  for (i += 1; i < words.length; i += 1) {
    const word = words[i];
    if (options && word === "--") {
      options = false;
    } else if (options && word.startsWith("-") && word !== "-") {
      if (takesValue(manager, binary, word, words[i + 1], subcommand === undefined)) i += 1;
    } else if (subcommand === undefined) {
      if (binary === "yarn" && word === "workspace") i += 1;
      else if (binary === "yarn" && word === "global") continue;
      else if (binary === "npm" && word === "pkg") subcommand = "pkg";
      else if (manager.adds.includes(word)) subcommand = word;
      else return [];
    } else if (subcommand === "pkg") {
      if (word !== "set") return [];
      subcommand = "pkg set";
    } else {
      const declaration = subcommand === "pkg set" ? pkgSetDeclaration(word) : argumentDeclaration(word);
      if (declaration) declarations.push(declaration);
    }
  }
  return declarations;
}

/** One `npm pkg set` pair that sets a dependency: `dependencies.<name>=<spec>` or `dependencies[<name>]=<spec>`. */
function pkgSetDeclaration(pair) {
  const match = /^(?:dependencies|devDependencies|optionalDependencies|peerDependencies)(?:\.([^=[\]]+)|\[([^\]]+)\])=([\s\S]*)$/.exec(pair);
  return match ? { name: match[1] ?? match[2], spec: match[3] } : undefined;
}

/** One install argument (`name`, `name@spec`, `@scope/name@spec`) as a declaration; a tarball file is not one. */
function argumentDeclaration(argument) {
  const at = argument.indexOf("@", argument.startsWith("@") ? 1 : 0);
  const name = at < 0 ? argument : argument.slice(0, at);
  if (/\.(?:tgz|tar\.gz|tar)$/i.test(name)) return undefined;
  return { name, spec: at < 0 ? "" : argument.slice(at + 1) };
}

/** The four dependency maps of a manifest's text, or undefined when it is not a JSON object. Nothing else is read. */
function dependencyMaps(text) {
  const data = jsonObject(text);
  if (!data) return undefined;
  return GUARD_DEPENDENCY_MAPS.map(section => {
    const map = data[section];
    const entries = new Map();
    if (map && typeof map === "object" && !Array.isArray(map)) {
      for (const [name, spec] of Object.entries(map)) if (typeof spec === "string") entries.set(name, spec);
    }
    return entries;
  });
}

/** The declarations whose spec `after` adds or changes, map by map; `before` undefined counts as empty. */
function changedDeclarations(before, after) {
  const changed = [];
  after.forEach((entries, index) => {
    for (const [name, spec] of entries) {
      if (before?.[index].get(name) !== spec) changed.push({ name, spec });
    }
  });
  return changed;
}

/** One Edit applied as Claude Code applies it, or undefined when Claude Code would refuse it (no match, not unique). */
function applyEdit(text, edit) {
  const oldText = edit?.old_string;
  const newText = edit?.new_string;
  if (typeof oldText !== "string" || typeof newText !== "string") return undefined;
  if (oldText === "") return text === "" ? newText : undefined;
  const first = text.indexOf(oldText);
  if (first < 0) return undefined;
  if (edit.replace_all === true) return text.split(oldText).join(newText);
  if (text.indexOf(oldText, first + 1) >= 0) return undefined;
  return text.slice(0, first) + newText + text.slice(first + oldText.length);
}

/** The manifest on disk: "" when there is none yet. */
function readManifest(file) {
  let stat;
  try {
    stat = statSync(file);
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return "";
    throw error;
  }
  if (!stat.isFile()) throw new Error("it is not a file");
  return readFileSync(file, "utf8");
}

/** A JSON object's fields from text, or undefined. */
function jsonObject(text) {
  if (typeof text !== "string") return undefined;
  try {
    const data = JSON.parse(text.replace(/^\uFEFF/, ""));
    return data && typeof data === "object" && !Array.isArray(data) ? data : undefined;
  } catch {
    return undefined;
  }
}

function readText(file) {
  try {
    return statSync(file).isFile() ? readFileSync(file, "utf8") : undefined;
  } catch {
    return undefined;
  }
}

/** One YAML scalar from a pnpm-workspace.yaml list item: quoted, or plain up to a comment. */
function yamlScalar(text) {
  const value = text.trim();
  if (value[0] === "'" || value[0] === '"') {
    const end = value.indexOf(value[0], 1);
    return end < 0 ? value.slice(1) : value.slice(1, end);
  }
  return value.replace(/\s+#.*$/, "").replace(/^#.*$/, "").trim();
}

/** The `packages:` list of a pnpm-workspace.yaml, as a block list or a [flow, list]. No YAML library: just this key. */
export function pnpmWorkspacePackages(text) {
  const patterns = [];
  const lines = String(text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const key = /^packages\s*:(.*)$/.exec(lines[i]);
    if (!key) continue;
    const rest = key[1].trim();
    if (rest.startsWith("[")) {
      const end = rest.lastIndexOf("]");
      patterns.push(...rest.slice(1, end < 0 ? rest.length : end).split(",").map(yamlScalar));
      continue;
    }
    for (i += 1; i < lines.length; i += 1) {
      const line = lines[i];
      if (!line.trim() || /^\s*#/.test(line)) continue;
      const item = /^\s*-\s*(.*)$/.exec(line);
      if (item) patterns.push(yamlScalar(item[1]));
      else if (!/^\s/.test(line)) { i -= 1; break; }
    }
  }
  return patterns.filter(Boolean);
}

/** The folders under `dir` (not node_modules, not hidden), following a link only for a single level. */
function childFolders(dir, budget, followLinks) {
  if (budget.left <= 0) return [];
  budget.left -= 1;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.filter(entry => {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) return false;
    if (entry.isDirectory()) return true;
    if (!followLinks || !entry.isSymbolicLink()) return false;
    try { return statSync(path.join(dir, entry.name)).isDirectory(); } catch { return false; }
  }).map(entry => path.join(dir, entry.name));
}

/** The first `{a,b}` group of a pattern: what comes before and after it, and its choices; undefined when it has none. */
function firstBraceGroup(pattern) {
  for (let open = pattern.indexOf("{"); open >= 0; open = pattern.indexOf("{", open + 1)) {
    let depth = 0;
    const commas = [];
    for (let i = open; i < pattern.length; i += 1) {
      if (pattern[i] === "{") depth += 1;
      else if (pattern[i] === "," && depth === 1) commas.push(i);
      else if (pattern[i] === "}" && (depth -= 1) === 0) {
        if (!commas.length) break;
        const choices = [];
        let from = open + 1;
        for (const cut of [...commas, i]) {
          choices.push(pattern.slice(from, cut));
          from = cut + 1;
        }
        return { head: pattern.slice(0, open), choices, tail: pattern.slice(i + 1) };
      }
    }
  }
  return undefined;
}

/**
 * A pattern with `{a,b}` groups as the patterns it stands for, depth first, stopping once `limit` (256) exist, so a
 * pattern with many groups costs at most `limit` expansions and never holds the hook.
 */
export function expandBraces(pattern, limit = 256) {
  const out = [];
  const expand = text => {
    if (out.length >= limit) return;
    const group = firstBraceGroup(text);
    if (!group) {
      out.push(text);
      return;
    }
    for (const choice of group.choices) {
      expand(group.head + choice + group.tail);
      if (out.length >= limit) return;
    }
  };
  // More groups than this is no workspace list; the pattern is read as it is written.
  if ((pattern.match(/\{/g) ?? []).length > 64) return [pattern];
  expand(pattern);
  return out;
}

/** The folders one workspace pattern names under `root`: literal segments, `*` (or `pkg-*`) and `**`. */
function workspaceFolders(root, pattern, budget) {
  const clean = pattern.trim().replace(/^\.\//, "").replace(/\/+$/, "");
  // A negated pattern only narrows the set; reading the folder anyway withholds more, never less.
  if (!clean || clean.startsWith("!")) return [];
  let folders = [root];
  for (const segment of clean.split("/").filter(part => part && part !== ".")) {
    const next = [];
    for (const folder of folders) {
      if (segment === "**") {
        const queue = [folder];
        while (queue.length && budget.left > 0) {
          const current = queue.shift();
          next.push(current);
          queue.push(...childFolders(current, budget, false));
        }
      } else if (segment.includes("*")) {
        const match = new RegExp("^" + segment.split("*").map(part => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*") + "$");
        next.push(...childFolders(folder, budget, true).filter(child => match.test(path.basename(child))));
      } else {
        next.push(path.join(folder, segment));
      }
    }
    folders = [...new Set(next)];
  }
  return folders;
}

/**
 * The names of the project's own packages, read on this device only: each manifest's `name`, and the `name` of every
 * package in the folders its `workspaces` (a list or `{ packages }`) or its folder's pnpm-workspace.yaml `packages`
 * name. `manifests` are `{ dir, text }`: the project's root package.json and the one a Write or Edit proposes.
 */
export function workspacePackageNames(manifests) {
  const names = new Set();
  const budget = { left: GUARD_WORKSPACE_WALK_LIMIT };
  const seen = new Set();
  for (const { dir, text } of manifests) {
    const key = dir + "\0" + text;
    if (seen.has(key)) continue;
    seen.add(key);
    const data = jsonObject(text);
    if (typeof data?.name === "string") names.add(data.name);
    const listed = Array.isArray(data?.workspaces) ? data.workspaces : Array.isArray(data?.workspaces?.packages) ? data.workspaces.packages : [];
    const pnpm = readText(path.join(dir, "pnpm-workspace.yaml")) ?? readText(path.join(dir, "pnpm-workspace.yml"));
    const patterns = [...listed.filter(pattern => typeof pattern === "string"), ...(pnpm ? pnpmWorkspacePackages(pnpm) : [])];
    for (const pattern of patterns.flatMap(pattern => expandBraces(pattern))) {
      for (const folder of workspaceFolders(dir, pattern, budget)) {
        const name = jsonObject(readText(path.join(folder, "package.json")))?.name;
        if (typeof name === "string") names.add(name);
      }
    }
  }
  return names;
}

/** The hosts of the public npm registries; an .npmrc scope mapped to any other host is private. */
const PUBLIC_REGISTRY_HOSTS = ["registry.npmjs.org", "registry.npmjs.com", "registry.yarnpkg.com"];

/**
 * Whether an .npmrc registry value names a public npm registry. A value that does not parse as an http(s) URL does not,
 * nor one with `${…}`, `;` or `#` in it (npm would expand or cut it, so what it reaches is not known).
 */
export function isPublicRegistry(value) {
  const text = String(value).trim();
  if (/\$\{|[;#]/.test(text)) return false;
  try {
    const url = new URL(text);
    return (url.protocol === "https:" || url.protocol === "http:") && PUBLIC_REGISTRY_HOSTS.includes(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

const unquote = text => (text.length >= 2 && (text[0] === '"' || text[0] === "'") && text.at(-1) === text[0] ? text.slice(1, -1).trim() : text);

/**
 * The `@scope:registry=<value>` lines of one .npmrc as `{ scope, registry }`, in order, read as npm's `ini` does: lines
 * end at any run of CR or LF, a leading BOM is dropped, `#` and `;` start a comment line, whitespace and one pair of
 * quotes around the key and around the value are trimmed, `@scope:registry[]` is the same key, the scope is lower
 * case, and `${VAR}` is not expanded.
 */
export function parseNpmrc(text) {
  const found = [];
  for (const raw of String(text).replace(/^\uFEFF/, "").split(/[\r\n]+/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    const equals = line.indexOf("=");
    if (equals < 0) continue;
    const key = /^(@[^:\s/]+)\s*:\s*registry(?:\[\])?$/i.exec(unquote(line.slice(0, equals).trim()));
    if (!key) continue;
    found.push({ scope: key[1].toLowerCase(), registry: unquote(line.slice(equals + 1).trim()) });
  }
  return found;
}

/**
 * The `"@scope:registry" "<url>"` lines of one Yarn classic .yarnrc as `{ scope, registry }`: key and value are
 * separated by a space or a colon (`"@scope:registry": "<url>"`, as Yarn's own parser allows), quotes are optional,
 * `#` starts a comment line.
 */
export function parseYarnrc(text) {
  const found = [];
  for (const raw of String(text).replace(/^\uFEFF/, "").split(/[\r\n]+/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^("|')?(@[^:\s"'/]+):registry\1(?=[\s:"'])\s*:?\s*([^\s:][\s\S]*)$/i.exec(line);
    if (match) found.push({ scope: match[2].toLowerCase(), registry: unquote(match[3].trim()) });
  }
  return found;
}

/** The scope of a scoped package name (`@acme` for `@acme/x`), else undefined. */
export function scopeOf(name) {
  return typeof name === "string" && name.startsWith("@") && name.includes("/") ? name.slice(0, name.indexOf("/")).toLowerCase() : undefined;
}

/**
 * The private scopes of a project, read on this device only: from the `.npmrc` in each of `dirs` (the folders the
 * caller walked), the user's config (the file `NPM_CONFIG_USERCONFIG` / `npm_config_userconfig` names, else `.npmrc`
 * in the home folder) and the global config named by `NPM_CONFIG_GLOBALCONFIG` / `npm_config_globalconfig`, and Yarn
 * classic's `.yarnrc` in each of `dirs` and the home folder. `extra` adds `files` and `yarnFiles` (more .npmrc and
 * .yarnrc paths), `texts` and `yarnTexts` (.npmrc and .yarnrc text read elsewhere, such as from Git) and `registries`
 * (`{ scope, registry }` set on a command line). A file that can't be read is skipped; every source is unioned.
 */
export function privateScopes(dirs, env = process.env, extra = {}) {
  const user = env?.NPM_CONFIG_USERCONFIG || env?.npm_config_userconfig
    || path.join(env?.HOME || env?.USERPROFILE || homedir(), ".npmrc");
  const global = env?.NPM_CONFIG_GLOBALCONFIG || env?.npm_config_globalconfig;
  const scopes = new Set();
  const add = entries => { for (const { scope, registry } of entries) if (!isPublicRegistry(registry)) scopes.add(scope); };
  for (const file of [...dirs.map(dir => path.join(dir, ".npmrc")), user, ...(global ? [global] : []), ...(extra.files ?? [])]) {
    const text = readText(file);
    if (text !== undefined) add(parseNpmrc(text));
  }
  // Yarn classic's .yarnrc, on the same folder chain and in the home folder.
  const home = env?.HOME || env?.USERPROFILE || homedir();
  for (const file of [...dirs.map(dir => path.join(dir, ".yarnrc")), path.join(home, ".yarnrc"), ...(extra.yarnFiles ?? [])]) {
    const text = readText(file);
    if (text !== undefined) add(parseYarnrc(text));
  }
  for (const text of extra.texts ?? []) add(parseNpmrc(text));
  for (const text of extra.yarnTexts ?? []) add(parseYarnrc(text));
  add(extra.registries ?? []);
  return scopes;
}

/**
 * A folder argument as the shell would give it, as a list of candidates, or undefined when it can't be known here: a
 * leading `~` or `~/` is the home folder (the one the user config uses), `$HOME`, `${HOME}` and `$CLAUDE_PROJECT_DIR`
 * come from `env`, and `$PWD` and `git rev-parse --show-toplevel` (written as GIT_TOP_TOKEN, the nearest folder up that
 * holds a `.git`, at most 20 levels) give one candidate for each of `folders`, the folders the shell may be in. Any
 * other `$VAR`, a command substitution or a glob in the word as written, a top level not found, or `folders` undefined
 * (past GUARD_FOLDER_CANDIDATES) when the word needs them is unknown. A relative result is left for the caller to
 * resolve.
 */
const GIT_TOP_TOKEN = "__cortex_git_toplevel__";
const GIT_TOP_COMMAND = /\$\(\s*git\s+rev-parse\s+--show-toplevel\s*\)|`\s*git\s+rev-parse\s+--show-toplevel\s*`/g;
/** At most this many folders the shell may be in for one argument; a line that has visited more makes it unknown. */
const GUARD_FOLDER_CANDIDATES = 64;
const PWD_VARIABLE = /\$\{PWD\}|\$PWD(?![A-Za-z0-9_])/;

function gitTopFrom(start) {
  let dir = start;
  for (let level = 0; level <= 20; level += 1) {
    try { statSync(path.join(dir, ".git")); return dir; } catch { /* keep looking */ }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}

function expandFolder(word, env, folders) {
  const home = env?.HOME || env?.USERPROFILE || homedir();
  const tilde = word === "~" || word.startsWith("~/");
  if (!tilde && word.startsWith("~")) return undefined;
  const values = { HOME: home, CLAUDE_PROJECT_DIR: env?.CLAUDE_PROJECT_DIR };
  const names = ["PWD", ...Object.keys(values).filter(name => values[name] !== undefined)].join("|");
  const known = new RegExp(`\\$\\{(${names})\\}|\\$(${names})(?![A-Za-z0-9_])|${GIT_TOP_TOKEN}`, "g");
  const rest = tilde ? word.slice(1) : word;
  // Anything else the shell would expand (another $VAR, a substitution, a glob) is unknown. It is looked for in the word
  // as written, less the parts read here, never in what they stand for: a project in a folder named `app (1)` is known.
  if (/[$`*?[\]{}]|\(/.test(rest.replace(known, ""))) return undefined;
  // PWD and the Git top level depend on the folder the shell is in, never the hook's own. A `cd` in a subshell or a
  // `popd` can put the shell back in an earlier folder, so each folder it may be in gives a candidate; all are read.
  const perFolder = PWD_VARIABLE.test(rest) || rest.includes(GIT_TOP_TOKEN);
  if (perFolder && folders === undefined) return undefined;
  const texts = [];
  for (const folder of perFolder ? folders : [undefined]) {
    const top = folder !== undefined && rest.includes(GIT_TOP_TOKEN) ? gitTopFrom(folder) : undefined;
    if (folder !== undefined && rest.includes(GIT_TOP_TOKEN) && top === undefined) return undefined;
    // One pass, so nothing a value holds is expanded again.
    texts.push((tilde ? home : "") + rest.replace(known, (match, braced, bare) => {
      if (match === GIT_TOP_TOKEN) return top;
      const name = braced ?? bare;
      return name === "PWD" ? folder : values[name];
    }));
  }
  return texts;
}

/** Words before a command that are not the command: shell keywords, and `time` (whose options are skipped too). */
const SHELL_PREFIXES = new Set(["{", "(", "!", "if", "then", "else", "elif", "do", "while", "until", "time"]);
/**
 * A word that changes CDPATH, or names it for a command that may (`CDPATH=`, `CDPATH+=`, `export CDPATH`,
 * `declare -x CDPATH=…`, `unset CDPATH`, and zsh's `cdpath=(…)`, `cdpath+=(…)`, `cdpath[1]=…`).
 */
const CDPATH_WORD = /^(?:CDPATH|cdpath)(?:\[[^\]]*\])?(?:\+?=|$)/;
/** An npm config file set for a command (`NPM_CONFIG_USERCONFIG=rc npm i`, `env npm_config_globalconfig=rc …`); npm reads the name in any case. */
const CONFIG_VARIABLE = /^npm_config_(?:userconfig|globalconfig)=([\s\S]*)$/i;

/**
 * What a command line says about the folder and the config npm and Yarn read, over the words of every simple command:
 * `dirs` (the target of `cd` and `pushd`, each resolved against the folder the one before left, starting at `base`, and
 * also against `base` alone; and the folder `--prefix`, `--dir`, `--cwd`, `--chdir`, `-C` and sudo's `-D` name),
 * `files` (`--userconfig`, `--globalconfig`, and `NPM_CONFIG_USERCONFIG=` / `NPM_CONFIG_GLOBALCONFIG=` on the line, in
 * any case), `yarnFiles` (`--use-yarnrc`) and `registries` (a `--@scope:registry=<url>` or `--@scope:registry <url>`
 * flag). A `cd` is found behind shell keywords (`if`, `then`, `do`, `{`, `!`, `time` …), assignments (`FOO=1 cd`) and
 * `builtin`/`command` with their options. The shell may be in any folder the line has been in so far (`base`, every
 * `cd`/`pushd` target, alone and chained, and every folder a folder flag names), since a `cd` inside `( … )` or a `popd`
 * can put it back in an earlier one: a relative folder or file argument, `$PWD` and the Git top level give one path for
 * each of those folders, and all are kept. `unknown` is true when a folder or file argument can't be resolved: `cd -`,
 * a bare `cd`, a `cd` to a bare relative name (not `./x`, `../x` or a path that expands to an absolute one) with CDPATH
 * set in `env` or changed on the line before it, a command run by `eval`, an unset or other `$VAR`, an empty value, a
 * value a command substitution or a backtick took, a glob, or more than GUARD_FOLDER_CANDIDATES folders where the
 * argument needs them.
 */
export function commandContext(commands, base, env = process.env, substituted = false) {
  const context = { dirs: [], files: [], yarnFiles: [], registries: [], unknown: false };
  let current = base;
  const visited = new Set([base]);
  // With CDPATH set, a `cd` to a bare relative name may go to a folder under any of its entries.
  let cdpath = typeof env?.CDPATH === "string" && env.CDPATH !== "";
  // The folders the shell may be in at this point, the one the line has moved to first; undefined past the cap.
  const folders = () => {
    const all = [...new Set([current, ...visited])];
    return all.length > GUARD_FOLDER_CANDIDATES ? undefined : all;
  };
  // A folder or file argument as absolute paths, or undefined when it can't be resolved. A relative one is resolved
  // against `from` when given (the target of `cd` or `pushd`), else against every folder the shell may be in.
  const resolve = (value, from) => {
    // The words of a command substitution are read apart from the word that held it, so a folder argument of a line
    // with one (`substituted`) may have lost part of its text: it counts as unknown, as does an empty or missing one.
    const where = folders();
    const texts = value === undefined || value === "" || substituted ? undefined : expandFolder(value, env, where);
    // A relative path with nothing to resolve it from (more folders than the cap) is unknown too.
    if (texts === undefined || (from === undefined && where === undefined && texts.some(text => !path.isAbsolute(text)))) {
      context.unknown = true;
      return undefined;
    }
    return [...new Set(texts.flatMap(text => path.isAbsolute(text) ? [path.resolve(text)]
      : from !== undefined ? [path.resolve(from, text)] : where.map(folder => path.resolve(folder, text))))];
  };
  // A folder the shell or a command runs in: its config is read, and later relative arguments are resolved from it too.
  const visit = dirs => {
    for (const dir of dirs) {
      context.dirs.push(dir);
      visited.add(dir);
    }
  };
  for (const words of commands) {
    // Any change to CDPATH on the line, even an empty one, counts from then on.
    if (words.some(word => CDPATH_WORD.test(word))) cdpath = true;
    // The command word, past shell keywords, assignments, and `builtin`/`command`/`time` with their options.
    let first = 0;
    while (first < words.length && (SHELL_PREFIXES.has(words[first]) || ASSIGNMENT.test(words[first]) || words[first] === "builtin" || words[first] === "command")) {
      const prefix = words[first];
      first += 1;
      if (prefix === "time" || prefix === "builtin" || prefix === "command") {
        while (first < words.length && words[first].startsWith("-") && words[first] !== "-") {
          first += 1;
          if (words[first - 1] === "--") break;
        }
      }
    }
    // What `eval` runs is text the hook does not read as commands (`eval "cd frontend"`): the folder is unknown.
    if (words[first] === "eval") context.unknown = true;
    if (words[first] === "cd" || words[first] === "pushd") {
      const target = words.slice(first + 1).find(candidate => !candidate.startsWith("-") || candidate === "-");
      // CDPATH is searched only for a name that is still relative once expanded and does not start with ./ or ../.
      const searched = cdpath && target !== undefined && target !== "-"
        && (expandFolder(target, env, folders()) ?? [target]).some(text => !path.isAbsolute(text) && !/^\.\.?(?:\/|$)/.test(text));
      const chained = target === undefined || target === "-" || searched ? undefined : resolve(target, current);
      if (chained === undefined) {
        context.unknown = true;
      } else {
        visit([...(resolve(target, base) ?? []), ...chained]);
        // The folder the commands after it run in: the target resolved from where the line was (`current` first).
        current = chained[0];
      }
    }
    // Inside sudo's options, -D <folder> (or -D<folder>) is the folder it runs the command in; elsewhere -D is another
    // flag (npm's --save-dev).
    let sudoOptions = false;
    for (let i = 0; i < words.length; i += 1) {
      const word = words[i];
      const next = words[i + 1];
      const variable = CONFIG_VARIABLE.exec(word);
      if (variable) {
        context.files.push(...(resolve(variable[1]) ?? []));
        continue;
      }
      const short = /^-([CD])([\s\S]*)$/.exec(word);
      const flag = /^(--prefix|--dir|--cwd|--chdir|--userconfig|--globalconfig|--use-yarnrc)(?:=([\s\S]*))?$/.exec(word)
        ?? (short && (short[1] === "C" || sudoOptions) ? [word, "-C", short[2] || undefined] : null);
      if (flag) {
        const value = flag[2] ?? next;
        // Always resolved, so an empty value or one a substitution took is unknown. Only on a line with nothing hidden is
        // a flag with no value after it (`ls -C`) left alone: it names no folder.
        if (value !== undefined || substituted) {
          const resolved = resolve(value) ?? [];
          if (flag[1] === "--use-yarnrc") context.yarnFiles.push(...resolved);
          else if (flag[1] === "--userconfig" || flag[1] === "--globalconfig") context.files.push(...resolved);
          else visit(resolved);
        }
        if (sudoOptions && flag[2] === undefined) i += 1;
        continue;
      }
      const scoped = /^--(@[^:=\s/]+):registry(?:=([\s\S]*))?$/i.exec(word);
      if (scoped) context.registries.push({ scope: scoped[1].toLowerCase(), registry: scoped[2] ?? next ?? "" });
      if (sudoOptions) {
        if (word === "--" || !word.startsWith("-")) sudoOptions = false;
        else if (!word.includes("=") && COMMAND_WRAPPERS.sudo.values.includes(word)) i += 1;
      } else if (word === "sudo" || word.endsWith("/sudo")) {
        sudoOptions = true;
      }
    }
  }
  return context;
}

/** The private scope a declaration would send: its declared name's, or its alias target's. Undefined when neither is private. */
export function privateScopeOf(declaration, scopes) {
  if (!scopes?.size) return undefined;
  const declared = scopeOf(declaration.name);
  if (declared && scopes.has(declared)) return declared;
  const target = scopeOf(declarationToSend(declaration.name, declaration.spec)?.name);
  return target && scopes.has(target) ? target : undefined;
}

/** The note for a withheld scope: local only, like the workspace names it sits beside. */
export const withheldScopeNote = scope => `${scope} is mapped to another registry by your npm or Yarn config, so no package in it was sent to CORTEX.`;

/**
 * `start` and the folders above it, up to and including the Git top level (a folder holding `.git`, a folder or a
 * file), at most 10 levels up. A workspace root may sit above the folder Claude Code was opened in.
 */
function workspaceRoots(start) {
  const folders = [];
  let dir = start;
  for (let level = 0; level <= 10; level += 1) {
    folders.push(dir);
    let top = false;
    try { statSync(path.join(dir, ".git")); top = true; } catch { /* not the top level */ }
    const parent = path.dirname(dir);
    if (top || parent === dir) break;
    dir = parent;
  }
  return folders;
}

/**
 * The tool sent for a declaration: name@version when the version may be sent, else the name's npm page; or nothing,
 * also when the declared name or the name it would send (an alias's target) is one of the project's own packages.
 */
function toolFor(declaration, local) {
  if (local.has(declaration.name)) return undefined;
  const sent = declarationToSend(declaration.name, declaration.spec);
  if (!sent || !isNpmName(sent.name) || local.has(sent.name)) return undefined;
  const named = sent.version === undefined ? undefined : `${sent.name}@${sent.version}`;
  return named && named.length <= GUARD_TOOL_LENGTH
    ? { tool: named, label: named }
    : { tool: `https://npmjs.com/package/${sent.name}`, label: sent.name };
}

/**
 * What one tool call asks CORTEX to check: `{ declarations, manifests }` (possibly none) or `{ note }` when it cannot
 * be read. `manifests` are the edited package.json before and after, `{ dir, text }`, for workspacePackageNames.
 * The event's folder (its `cwd`; an empty or relative one is read from `cwd`, the hook's own folder) is where the
 * command starts and what a relative file path is resolved from.
 */
export function readToolCall(event, cwd = process.cwd(), env = process.env) {
  const tool = event?.tool_name;
  const input = event?.tool_input;
  if (!input || typeof input !== "object") return { declarations: [] };
  const base = path.resolve(cwd, typeof event.cwd === "string" && event.cwd ? event.cwd : cwd);
  if (tool === "Bash") {
    if (typeof input.command !== "string") return { declarations: [] };
    // `$(git rev-parse --show-toplevel)` is the one substitution read: it becomes a token expandFolder resolves.
    const line = input.command.replace(GIT_TOP_COMMAND, GIT_TOP_TOKEN);
    const commands = shellCommands(line);
    return { declarations: commands.flatMap(commandDeclarations), manifests: [], context: commandContext(commands, base, env, /\$\(|`/.test(line)) };
  }
  if (tool !== "Write" && tool !== "Edit" && tool !== "MultiEdit") return { declarations: [] };
  if (typeof input.file_path !== "string") return { declarations: [] };
  const parts = input.file_path.split(/[\\/]/);
  if (parts.at(-1) !== "package.json" || parts.includes("node_modules")) return { declarations: [] };
  const file = path.resolve(base, input.file_path);

  let before;
  try {
    before = readManifest(file);
  } catch (error) {
    return { note: `could not read ${parts.at(-1)} (${error instanceof Error ? plain(error.message) : "unreadable"}), so this change was not checked.` };
  }
  let after;
  if (tool === "Write") {
    after = typeof input.content === "string" ? input.content : undefined;
  } else {
    const edits = tool === "Edit" ? [input] : Array.isArray(input.edits) ? input.edits : [];
    after = edits.length ? before : undefined;
    for (const edit of edits) {
      after = applyEdit(after, edit);
      if (after === undefined) break;
    }
  }
  // Claude Code refuses an edit that does not apply, so the manifest stays as it is: nothing to check.
  if (after === undefined) return { declarations: [] };
  const proposed = dependencyMaps(after);
  if (!proposed) return { note: "the proposed package.json is not a JSON object, so this change was not checked." };
  const dir = path.dirname(file);
  return { declarations: changedDeclarations(dependencyMaps(before), proposed), manifests: [{ dir, text: before }, { dir, text: after }] };
}

/** Text from CORTEX's answer, on one line, without control characters. */
function plain(value) {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").trim().slice(0, 500);
}

/**
 * Whether a caution in CORTEX's answer fails its item (rulings D7 and R11): an OSV malicious-package advisory, or a
 * critical advisory whose ranges cover the version judged. The same rule as lib/stack-check-contract.ts isFailingCaution.
 */
export function isFailingCaution(caution) {
  return caution?.kind === "malicious-package"
    || (caution?.kind === "security-advisory" && caution?.severity === "critical" && !caution?.versionsNotStated);
}

/**
 * The advisory that fails an answered item: `{ caution, text, url }`, or undefined. `text` is the advisory sentence
 * from the item's note when the note carries it (without its link and final full stop), else the caution's own text;
 * `url` is the advisory's OSV page, else the caution's source.
 */
export function failingAdvisoryOf(item) {
  const cautions = Array.isArray(item?.package?.cautions) ? item.package.cautions : [];
  const caution = cautions.find(isFailingCaution);
  if (!caution) return undefined;
  const id = typeof caution.id === "string" && caution.id ? caution.id : undefined;
  const url = id ? `https://osv.dev/vulnerability/${encodeURIComponent(id)}` : typeof caution.source === "string" ? caution.source : undefined;
  const note = typeof item.note === "string" ? item.note : "";
  const at = id ? note.indexOf(`OSV lists ${id},`) : -1;
  let text = at >= 0 ? note.slice(at) : String(caution.text ?? "");
  if (at >= 0) {
    const end = text.indexOf(url ? `: ${url}.` : ".");
    text = end >= 0 ? text.slice(0, end) : text;
  }
  return { caution, text: text.replace(/\.$/, ""), ...(url ? { url } : {}) };
}

/** An advisory as one line of text: its sentence, then its link. */
export function advisoryLine(advisory) {
  return `${plain(advisory.text)}${advisory.url ? `: ${plain(advisory.url)}` : ""}.`;
}

function failureLines(label, item, apiOrigin) {
  const lines = [`- ${label} (${plain(item.status)})`];
  const pkg = item.package;
  if (pkg?.verdict === "retired") {
    lines.push(`  Lifecycle: ${plain(pkg.headline)} ${plain(pkg.reason)}`);
    if (pkg.useInstead) lines.push(`  Use instead: ${plain(pkg.useInstead.text)} (${plain(pkg.useInstead.source)})`);
  }
  const advisory = failingAdvisoryOf(item);
  if (advisory) lines.push(`  Advisory: ${advisoryLine(advisory)}`);
  for (const check of Array.isArray(item.checks) ? item.checks : []) {
    if (check?.status === "fail") lines.push(`  Rule conflict [${plain(check.key)}]: ${plain(check.detail)}${check.sourceUrl ? ` (${plain(check.sourceUrl)})` : ""}`);
  }
  if (item.replacement) {
    lines.push(`  Tested starter: ${plain(item.replacement.name)} — ${plain(item.replacement.detail)} (${apiOrigin}${plain(item.replacement.href)})`);
  }
  for (const alternative of (Array.isArray(item.alternatives) ? item.alternatives : []).slice(0, 3)) {
    const baseline = alternative?.baseline ? ` [Baseline ${plain(alternative.baseline.status)}${alternative.baseline.since ? " since " + plain(alternative.baseline.since) : ""}]` : "";
    const kind = alternative?.tier === "alternative" ? "Alternative" : `Alternative [${plain(alternative?.tier)}]`;
    lines.push(`  ${kind}: ${plain(alternative?.name)}${baseline} — ${plain(alternative?.detail)} (${plain(alternative?.sourceUrl)})`);
  }
  return lines;
}

/** The API origin: CORTEX_API_URL when it is an http(s) address, else the one the pack was made for. */
function apiOriginOf(settings, env) {
  const given = typeof env?.CORTEX_API_URL === "string" ? env.CORTEX_API_URL.trim() : "";
  if (given) {
    try {
      const url = new URL(given);
      if (url.protocol === "https:" || url.protocol === "http:") return url.origin;
    } catch { /* fall back */ }
  }
  return settings.origin;
}

/**
 * Checks one tool call: `{ exitCode, stdout, stderr }`, as letThrough (exit 0, cautions and notes for Claude as JSON on
 * stdout) or block (exit 2, the reason on stderr) make it. Requests go out in batches of GUARD_BATCH_SIZE, one after
 * another, all within GUARD_DEADLINE_MS; a batch CORTEX does not answer is noted and left unchecked.
 */
export async function guard(event, settings, { env = process.env, fetchImpl = globalThis.fetch, cwd = process.cwd() } = {}) {
  const call = readToolCall(event, cwd, env);
  if (call.note) return letThrough([GUARD_NOTE + call.note]);
  if (!call.declarations.length) return letThrough();
  // The project's root: where Claude Code says it is, else the session's folder.
  const eventCwd = typeof event?.cwd === "string" && event.cwd ? event.cwd : cwd;
  const given = typeof env?.CLAUDE_PROJECT_DIR === "string" && env.CLAUDE_PROJECT_DIR ? env.CLAUDE_PROJECT_DIR : eventCwd;
  const root = path.resolve(cwd, given);
  // Each start as given and as its real path: a project reached through a link still finds the workspace above it.
  const real = dir => {
    try { return realpathSync(dir); } catch { return dir; }
  };
  const eventDir = path.resolve(cwd, eventCwd);
  const starts = [...new Set([root, eventDir, ...(call.context?.dirs ?? []), ...call.manifests.map(manifest => manifest.dir)].flatMap(dir => [dir, real(dir)]))];
  const onDisk = [...new Set(starts.flatMap(workspaceRoots))].map(dir => ({ dir, text: readText(path.join(dir, "package.json")) }));
  const local = workspacePackageNames([...onDisk, ...call.manifests]);
  const scopes = privateScopes(onDisk.map(entry => entry.dir), env, { files: call.context?.files, yarnFiles: call.context?.yarnFiles, registries: call.context?.registries });
  const withheld = new Set();
  let unresolved = false;
  const labels = new Map();
  for (const declaration of call.declarations) {
    const scope = privateScopeOf(declaration, scopes);
    if (scope) {
      withheld.add(scope);
      continue;
    }
    if (call.context?.unknown && (scopeOf(declaration.name) || scopeOf(declarationToSend(declaration.name, declaration.spec)?.name))) {
      unresolved = true;
      continue;
    }
    const sent = toolFor(declaration, local);
    if (sent && !labels.has(sent.tool)) labels.set(sent.tool, sent.label);
  }
  const tools = [...labels.keys()];
  const notes = [...withheld].map(withheldScopeNote);
  if (unresolved) notes.push("the command changes to a folder CORTEX can't resolve, so scoped packages were not sent.");
  if (!tools.length) return letThrough(notes.map(note => GUARD_NOTE + note));

  const apiOrigin = apiOriginOf(settings, env);
  const deadline = AbortSignal.timeout(GUARD_DEADLINE_MS);
  const answered = [];
  for (let start = 0; start < tools.length; start += GUARD_BATCH_SIZE) {
    const batch = tools.slice(start, start + GUARD_BATCH_SIZE);
    const unchecked = `${batch.length} package${batch.length === 1 ? "" : "s"} unchecked`;
    let response;
    try {
      response = await fetchImpl(`${apiOrigin}/api/stack-check`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ tools: batch, requirements: settings.requirements ?? {}, ...(settings.starter ? { starter: settings.starter } : {}) }),
        signal: deadline,
      });
    } catch (error) {
      const left = tools.length - start;
      notes.push(`CORTEX was unreachable (${error instanceof Error ? plain(error.message) : "network error"}); ${left} package${left === 1 ? "" : "s"} unchecked.`);
      break;
    }
    if (!response.ok) {
      notes.push(`CORTEX answered HTTP ${response.status}; ${unchecked}.`);
      continue;
    }
    let payload;
    try {
      payload = await response.json();
    } catch {
      notes.push(`CORTEX's answer was not JSON; ${unchecked}.`);
      continue;
    }
    const items = Array.isArray(payload?.items) ? payload.items : undefined;
    if (!items) {
      notes.push(`CORTEX's answer had no items; ${unchecked}.`);
      continue;
    }
    // An answer counts only for the tool it names (as the site's reader checks); anything else is noted and fails open.
    batch.forEach((tool, index) => {
      if (index >= items.length) return;
      const item = items[index];
      const label = labels.get(tool);
      if (!item || typeof item !== "object" || Array.isArray(item)) notes.push(`CORTEX's answer for ${label} was empty, so ${label} was not checked.`);
      else if (item.input !== tool) notes.push(`CORTEX's answer for ${label} named another package (${plain(item.input)}), so ${label} was not checked.`);
      else answered.push({ label, item });
    });
    if (items.length !== batch.length) notes.push(`CORTEX answered ${items.length} of ${batch.length} packages.`);
  }

  const failing = answered.filter(({ item }) => item.status === "fail");
  // A failing item's advisory is shown in its own lines above, so it is not repeated here.
  const cautions = answered.flatMap(({ label, item }) => (Array.isArray(item.package?.cautions) ? item.package.cautions : [])
    .filter(caution => !(item.status === "fail" && caution === failingAdvisoryOf(item)?.caution))
    .map(caution => `- ${label}: [${plain(caution?.kind)}] ${plain(caution?.text)}${caution?.source ? ` (${plain(caution.source)})` : ""}`));
  const noteLines = notes.map(note => GUARD_NOTE + note);
  if (failing.length) {
    return block("CORTEX found a retired package, a failing advisory or a conflict with this project's requirements in this change:\n"
      + failing.flatMap(({ label, item }) => failureLines(label, item, apiOrigin)).join("\n") + "\n"
      + (cautions.length ? "Also noted:\n" + cautions.join("\n") + "\n" : "")
      + "This call was not run. Tell the person what CORTEX found, with its sources. To keep this dependency anyway, the person"
      + " runs the install or makes the edit themselves; otherwise change the dependency (for example to an option above).\n"
      + noteLines.map(line => line + "\n").join(""));
  }
  // The notes first: what was not sent or not checked is never cut while a caution is still shown.
  return letThrough([...noteLines, ...(cautions.length ? ["CORTEX cautions for this change:", ...cautions] : [])]);
}

/**
 * The hook's entry: reads the event from stdin, checks it, writes the outcome and exits. Never throws; a failure exits 0
 * with a note for Claude. On exit 0 stdout holds at most the one JSON object letThrough makes, and stderr nothing.
 */
export async function main(settings, { input = 0, env = process.env, fetchImpl = globalThis.fetch } = {}) {
  let outcome;
  try {
    const raw = readFileSync(input, "utf8");
    if (!raw.trim()) {
      outcome = letThrough();
    } else {
      let event;
      try {
        event = JSON.parse(raw);
      } catch {
        event = undefined;
      }
      outcome = event === undefined
        ? letThrough([GUARD_NOTE + "the hook's input was not JSON, so nothing was checked."])
        : await guard(event, settings, { env, fetchImpl });
    }
  } catch (error) {
    outcome = letThrough([`${GUARD_NOTE}the check stopped (${error instanceof Error ? plain(error.message) : "unknown error"}), so this change was not checked.`]);
  }
  // Exit once the output is written, so an open connection cannot hold the hook past its timeout.
  const write = (stream, text, then) => (text ? stream.write(text, then) : then());
  write(process.stdout, outcome.stdout, () => write(process.stderr, outcome.stderr, () => process.exit(outcome.exitCode)));
}

await main(CORTEX_SETTINGS);
