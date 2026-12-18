/**
 * The identity of one step on one file: the adapter, the project it checked
 * when it checks a complete program, and the path. Two projects that read
 * the same file are two steps, so a pass in one never stands in for the other.
 */
export interface StepIdentity {
  readonly adapter: string;
  readonly project?: string | undefined;
}

/** A map key for one engine start: the adapter and its project, if any. */
export const engineKey = ({ adapter, project }: StepIdentity): string =>
  `${adapter}\0${project ?? ""}`;

/** A map key for one step on one file. */
export const stepKey = (identity: StepIdentity, path: string): string =>
  `${engineKey(identity)}\0${path}`;

/** How a step names itself to a person: `adapter` or `adapter (project)`. */
export const stepLabel = ({ adapter, project }: StepIdentity): string =>
  project === undefined ? adapter : `${adapter} (${project})`;
