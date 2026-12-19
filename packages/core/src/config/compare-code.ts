import { z } from "zod";

import { EXACT_REPO_FILE } from "./delegates.ts";

const NameSchema = z
  .string()
  .regex(
    /^(?!(?:config|extensions)$)[a-z0-9][a-z0-9-]*$/u,
    "must use lowercase letters, digits, and hyphens and must not shadow a file-list key"
  );

const CodeFileSchema = z
  .string()
  .min(1)
  .regex(
    EXACT_REPO_FILE,
    "must be an exact root-relative file inside the repository"
  )
  .regex(/^[^:]+$/u, "must not contain a colon");

const FileListSchema = z.array(CodeFileSchema).min(1);

const CodeFilesSchema = z
  .strictObject({
    config: FileListSchema.optional(),
    extensions: FileListSchema.optional(),
  })
  .refine(
    (files) => files.config !== undefined || files.extensions !== undefined,
    { message: "must name config files, extension files, or both" }
  )
  .meta({ anyOf: [{ required: ["config"] }, { required: ["extensions"] }] });

const nonemptyRecord = <T extends z.ZodType>(value: T, what: string) =>
  z
    .record(NameSchema, value)
    .refine((record) => Object.keys(record).length > 0, {
      message: `must name at least one ${what}`,
    })
    .meta({ minProperties: 1 });

const GrantSchema = nonemptyRecord(CodeFilesSchema, "tool");
const NamedCodeSchema = nonemptyRecord(GrantSchema, "grant");

export const CompareSchema = z.strictObject({
  "allow-code": NamedCodeSchema.describe(
    "Named, inert grants of exact authored code entry files for one comparison."
  ),
});
