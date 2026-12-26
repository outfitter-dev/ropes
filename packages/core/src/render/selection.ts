import type { Selection } from "../contracts/plan.ts";

const shortSha = (sha: string): string => sha.slice(0, 12);

/** Human-readable scope summary lines for a partial `--changes` selection. */
export const selectionLines = (selection: Selection): string[] => {
  if (selection.kind !== "changes") {
    return [];
  }
  const details = [`--changes=${selection.selector}`];
  if (selection.baseRevision !== undefined) {
    details.push(`base ${shortSha(selection.baseRevision)}`);
  }
  if ((selection.deleted?.length ?? 0) > 0) {
    details.push(`${selection.deleted?.length ?? 0} deleted`);
  }
  if ((selection.renamed?.length ?? 0) > 0) {
    details.push(`${selection.renamed?.length ?? 0} renamed`);
  }
  const lines = [`Partial scope (${details.join(", ")}).`];
  if (selection.readsWorktreeBytes === true) {
    lines.push(
      "Reads working-tree file contents for staged paths; staged index contents are not checked separately."
    );
  }
  if ((selection.expandedAdapters?.length ?? 0) > 0) {
    lines.push(
      `Expanded to workspace scope for diff safety: ${selection.expandedAdapters?.join(", ")}.`
    );
  }
  return lines;
};

const SHOWN_PROJECTS = 3;

/**
 * Says which project checks a partial run left out, so a clean result is
 * never read as a type check that passed.
 */
export const omittedProjectNotices = (selection: Selection): string[] => {
  if (
    selection.kind === "workspace" ||
    selection.omittedProjects === undefined
  ) {
    return [];
  }
  const { omittedProjects: names } = selection;
  const more = names.length - SHOWN_PROJECTS;
  const listed = names.slice(0, SHOWN_PROJECTS).join(", ");
  return [
    `Types were not checked. A partial run leaves out the ${names.length === 1 ? "project" : `${names.length} projects`} in \`typescript.projects\` (${listed}${more > 0 ? ` and ${more} more` : ""}). Run \`rope check\` without paths or --changes to check them.`,
  ];
};

/** Machine- and human-visible notices attached to check/fix results for partial runs. */
export const selectionNotices = (selection: Selection): string[] => {
  if (selection.kind !== "changes") {
    return [];
  }
  const notices: string[] = [];
  if (selection.readsWorktreeBytes === true) {
    notices.push(
      "--changes=staged selects staged paths but checks working-tree file contents, not staged index blobs."
    );
  }
  if ((selection.expandedAdapters?.length ?? 0) > 0) {
    notices.push(
      `Partial run (--changes=${selection.selector}) expanded program-scope adapters to workspace scope: ${selection.expandedAdapters?.join(", ")}.`
    );
  }
  return notices;
};
