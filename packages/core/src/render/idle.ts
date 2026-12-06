import type { IdleBlocker, IdleCheck } from "../contracts/doctor.ts";

const where = ({ setting, source }: IdleBlocker): string =>
  source.kind === "file"
    ? `\`${source.key}\` in ${source.file}`
    : `the default \`${setting}\``;

const repair = (setting: IdleBlocker["setting"], them: string): string =>
  setting === "exclude"
    ? `take ${them} out of \`exclude\``
    : `add ${them} to \`include\` or remove \`include\``;

const sentence = (text: string): string =>
  `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** One line a person can act on for a check that is on and reads nothing. */
export const describeIdle = (idle: IdleCheck): string => {
  const one = idle.files === 1;
  const count = one ? "the one file" : `all ${idle.files} files`;
  const them = one ? "it" : "them";
  const [first, second] = idle.blockers;
  const named = idle.blockers.map(where).join(" and ");
  const verb = second === undefined ? "leaves" : "between them leave";
  const steps = idle.blockers
    .map(({ setting }) => repair(setting, them))
    .join(", and ");
  const end =
    first?.setting === "include" && second === undefined
      ? " to cover every file the checks that are on read"
      : " to run it";
  return `\`${idle.setting}\` is on, and ${idle.tool} has no file to check: ${named} ${verb} out ${count} it reads, such as ${idle.example}. ${sentence(steps)}${end}.`;
};
