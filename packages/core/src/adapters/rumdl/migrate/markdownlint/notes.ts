const CHOOSES: Readonly<Record<string, string>> = {
  globs: "include",
  ignores: "exclude",
};

const runnerNote = (file: string, key: string): string => {
  const ours = CHOOSES[key];
  if (ours !== undefined) {
    return `\`${key}\` in ${file} chooses files, which is the Ropes config's job. \`rope init\` writes it as \`${ours}\` in a new Ropes config. Add it by hand to one that is already there.`;
  }
  return key === "gitignore"
    ? `\`gitignore\` in ${file} needs no line here: Ropes leaves out the files git ignores.`
    : `\`${key}\` in ${file} is a markdownlint-cli2 setting with no equivalent here.`;
};

/**
 * Settings whose note asks nothing more of the rules: git's ignore list is
 * already honored, and the file choices are the Ropes config's to carry.
 */
export const SETTLED = new Set(["gitignore", ...Object.keys(CHOOSES)]);

/** A note for each runner setting. Only its `config` block holds rules. */
export const runnerNotes = (
  file: string,
  table: Readonly<Record<string, unknown>>,
  only: (key: string) => boolean = () => true
): string[] =>
  Object.keys(table)
    .filter((key) => key !== "config" && key !== "$schema" && only(key))
    .map((key) => runnerNote(file, key));
