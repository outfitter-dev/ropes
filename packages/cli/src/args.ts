import { parseArgs } from "node:util";

/**
 * The space form reads the words after the flag, so given before the command
 * it would take the command itself.
 */
export const COMMAND_FIRST =
  "--allow-code needs the command before it. Put the command first: rope compare --allow-code config.";

/**
 * After a space each word is one name. No name holds a comma, so a word with
 * one is refused rather than split into several names, which could turn a
 * path into permissions.
 */
const onlyName = (word: string): string => {
  if (word.includes(",")) {
    throw new Error(
      `--allow-code takes one name per word after a space, and \`${word}\` is not a name. Put paths before the flag, or after \`--\`.`
    );
  }
  return word;
};

/** Help and version answer before anything else is read. */
const asksForHelp = (argv: readonly string[]): boolean =>
  argv.some((arg) => ["-h", "--help", "-v", "--version"].includes(arg));

/** The space-form names from `start`, and the index after the last one. */
const namesFrom = (
  argv: readonly string[],
  start: number
): { names: string[]; next: number } => {
  const names: string[] = [];
  let next = start;
  while (next < argv.length && !(argv[next] ?? "").startsWith("-")) {
    names.push(onlyName(argv[next] ?? ""));
    next += 1;
  }
  return { names, next };
};

/**
 * `--allow-code` takes its names after an equals sign, or as the words that
 * follow it up to the next option or `--`. The words are joined into the
 * equals form, so both spellings give one request. Standing alone it names
 * nothing, which `compare` refuses. Given before any word, it would take the
 * command, so it is refused there.
 */
const CHANGES_KEYWORDS = new Set(["uncommitted", "staged", "pr"]);

const looksLikeRevision = (word: string): boolean =>
  CHANGES_KEYWORDS.has(word) ||
  word.includes("..") ||
  word.includes("~") ||
  word.includes("^") ||
  word === "HEAD" ||
  /^[0-9a-f]{7,40}$/iu.test(word);

const spelledChanges = (
  argv: readonly string[],
  start: number
): { readonly flag: string; readonly next: number } => {
  const nextWord = argv[start];
  if (
    nextWord !== undefined &&
    !nextWord.startsWith("-") &&
    looksLikeRevision(nextWord)
  ) {
    return { flag: `--changes=${nextWord}`, next: start + 1 };
  }
  return { flag: "--changes=uncommitted", next: start };
};

const spelled = (argv: readonly string[]): string[] => {
  const out: string[] = [];
  let index = 0;
  let worded = false;
  while (index < argv.length) {
    const arg = argv[index] ?? "";
    index += 1;
    if (arg === "--") {
      return [...out, arg, ...argv.slice(index)];
    }
    if (arg === "--changes") {
      const resolved = spelledChanges(argv, index);
      index = resolved.next;
      out.push(resolved.flag);
      continue;
    }
    if (arg !== "--allow-code") {
      worded ||= !arg.startsWith("-");
      out.push(arg);
      continue;
    }
    if (!worded && !asksForHelp(argv)) {
      throw new Error(COMMAND_FIRST);
    }
    const { names, next } = namesFrom(argv, index);
    index = next;
    out.push(`--allow-code=${names.join(",")}`);
  }
  return out;
};

export const invocation = (argv: readonly string[]) =>
  parseArgs({
    allowPositionals: true,
    args: spelled(argv),
    options: {
      "accept-new": { type: "boolean" },
      adapter: { type: "string" },
      "allow-code": { multiple: true, type: "string" },
      apply: { type: "boolean" },
      at: { type: "string" },
      audit: { type: "boolean" },
      candidate: { type: "string" },
      changes: { type: "string" },
      "dry-run": { type: "boolean" },
      file: { type: "string" },
      fix: { type: "boolean" },
      help: { short: "h", type: "boolean" },
      jq: { type: "string" },
      json: { type: "boolean" },
      "keep-gate": { multiple: true, type: "string" },
      list: { type: "boolean" },
      migration: { type: "string" },
      parent: { type: "string" },
      plan: { type: "boolean" },
      "require-adapter": { multiple: true, type: "string" },
      "require-staged": { type: "boolean" },
      rigging: { type: "boolean" },
      rule: { type: "string" },
      strict: { type: "boolean" },
      summary: { type: "boolean" },
      trace: { type: "boolean" },
      verbose: { type: "boolean" },
      version: { short: "v", type: "boolean" },
      yes: { short: "y", type: "boolean" },
    },
  });

type Values = ReturnType<typeof invocation>["values"];

const selectionProblem = (verb: string, values: Values): string | undefined => {
  if (
    values["require-staged"] === true &&
    (!["check", "fix", "explain"].includes(verb) ||
      values.migration !== undefined)
  ) {
    return "--require-staged is only for ordinary explain, check, and fix.";
  }
  if (verb === "inventory" && values.strict === true) {
    return "--strict does not apply to inventory.";
  }
  if (values.rigging === true && !["explain", "check"].includes(verb)) {
    return "--rigging is only for explain and check.";
  }
  if (values.rigging === true && values.migration !== undefined) {
    return "--rigging cannot be combined with --migration.";
  }
  return undefined;
};

const misplacedScope = (verb: string, values: Values): string | undefined => {
  if (
    values.changes !== undefined &&
    !["explain", "check", "fix"].includes(verb)
  ) {
    return "--changes is only for explain, check, and fix.";
  }
  if (values.changes !== undefined && values.migration !== undefined) {
    return "--changes cannot be combined with --migration.";
  }
  if (values.adapter !== undefined && verb !== "inspect") {
    return "--adapter is only for inspect.";
  }
  if (values.file !== undefined && verb !== "inspect") {
    return "--file is only for inspect.";
  }
  if (values.list === true && verb !== "inspect") {
    return "--list is only for inspect.";
  }
  if (values.plan === true && verb !== "inspect") {
    return "--plan is only for inspect.";
  }
  return values.verbose === true && !["check", "explain"].includes(verb)
    ? "--verbose is only for check and explain."
    : undefined;
};

/** An option that belongs to one verb and was given to another. */
const misplaced = (verb: string, values: Values): string | undefined => {
  if (values["accept-new"] === true && verb !== "rules") {
    return "--accept-new is only for rules baseline.";
  }
  if (
    (values["require-adapter"] !== undefined ||
      values["keep-gate"] !== undefined) &&
    verb !== "compare"
  ) {
    return "--require-adapter and --keep-gate are only for compare.";
  }
  if (values["allow-code"] !== undefined && verb !== "compare") {
    return "--allow-code is only for compare.";
  }
  if (values.fix === true && verb !== "doctor") {
    return "--fix is only for doctor.";
  }
  if (values.summary === true && verb !== "check") {
    return "--summary is only for check.";
  }
  if (values.summary === true && values.verbose === true) {
    return "--summary cannot be combined with --verbose.";
  }
  if (values.summary === true && values.migration !== undefined) {
    return "--summary cannot be combined with --migration.";
  }
  return selectionProblem(verb, values) ?? misplacedScope(verb, values);
};

export const incompatibleOption = (
  verb: string,
  values: Values
): string | undefined => {
  const elsewhere = misplaced(verb, values);
  if (elsewhere !== undefined) {
    return elsewhere;
  }
  if (values.apply === true && verb !== "codemod") {
    return "--apply is only for codemod.";
  }
  if (values.audit === true && verb !== "codemod") {
    return "--audit is only for codemod.";
  }
  if (
    values["dry-run"] === true &&
    !["codemod", "fix", "init", "migrate", "preset", "rules"].includes(verb) &&
    !(verb === "doctor" && values.fix === true)
  ) {
    return "--dry-run is only for codemod, fix, init, migrate, preset, doctor --fix, and rules adopt.";
  }
  if (values.yes === true && !["init", "preset", "rules"].includes(verb)) {
    return "--yes is only for init, preset adopt, preset eject, rules adopt, and rules baseline.";
  }
  if (values.rule !== undefined && values.migration !== undefined) {
    return "--rule cannot be combined with --migration.";
  }
  if (
    values.rule !== undefined &&
    !["codemod", "explain", "inspect"].includes(verb)
  ) {
    return "--rule is only for codemod, explain, and inspect.";
  }
  if (values.trace === true && verb !== "explain") {
    return "--trace is only for explain.";
  }
  if (
    values.at !== undefined &&
    !["explain", "check", "policy"].includes(verb)
  ) {
    return "--at is only for explain, check, and policy snapshot.";
  }
  return undefined;
};

/**
 * The names given to `--allow-code`, split at commas, from every time it was
 * given. Undefined without the flag. A flag with no name, even beside one
 * with names, gives an empty list, which `compare` refuses with the names it
 * takes.
 */
export const allowedCode = (
  given: readonly string[] | undefined
): string[] | undefined =>
  given?.some((value) => value.trim() === "") === true
    ? []
    : given
        ?.flatMap((value) => value.split(","))
        .map((name) => name.trim())
        .filter((name) => name !== "");
