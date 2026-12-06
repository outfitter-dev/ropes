import type { IdleCheck } from "../contracts/doctor.ts";
import { idleChecks } from "../policy/idle.ts";
import type { Prepared } from "./prepare.ts";

/**
 * The checks that are on and that the config leaves without a file, for the
 * whole repository. Package steps are judged as workspace steps, which does
 * not change whether a file is left out.
 */
export const idleOf = ({
  adapters,
  config,
  present,
  protectedPaths,
  root,
}: Prepared): IdleCheck[] =>
  idleChecks({
    config,
    descriptors: adapters.map(({ descriptor }) => descriptor),
    packages: [],
    present,
    ...(protectedPaths === undefined ? {} : { protectedPaths }),
    root: root.root,
  });
