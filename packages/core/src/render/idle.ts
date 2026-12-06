import type { IdleCheck } from "../contracts/doctor.ts";

const where = ({ reason, source }: IdleCheck): string => {
  const key = reason === "excluded" ? "exclude" : "include";
  return source.kind === "file"
    ? `\`${source.key}\` in ${source.file}`
    : `the default \`${key}\``;
};

/** One line a person can act on for a check that is on and reads nothing. */
export const describeIdle = (idle: IdleCheck): string => {
  const one = idle.files === 1;
  const count = one ? "the one file" : `all ${idle.files} files`;
  const them = one ? "it" : "them";
  const repair =
    idle.reason === "excluded"
      ? `Take ${them} out of \`exclude\` to run it.`
      : `Add ${them} to \`include\`, or remove \`include\` to cover every file the checks that are on read.`;
  return `\`${idle.setting}\` is on, and ${idle.tool} has no file to check: ${where(idle)} leaves out ${count} it reads, such as ${idle.example}. ${repair}`;
};
