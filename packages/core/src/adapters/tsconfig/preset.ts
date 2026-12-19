import { realpath } from "node:fs/promises";
import path from "node:path";

import type { Adapter } from "../adapter.ts";
import { shippedPreset } from "../shipped.ts";
import { PRESET_PATH, ROOT_PATH } from "./paths.ts";
import { rootConfigFor } from "./root-config.ts";

export { PRESET_PATH, ROOT_PATH } from "./paths.ts";

/**
 * The shared strict compiler options. They name no files: the root
 * `tsconfig.json` extends the copy and states its own `include`.
 */
export const tsconfigPreset = (): Adapter =>
  shippedPreset({
    comment: "//",
    enabledBy: "typescript.preset",
    id: "tsconfig-preset",
    offers: {
      own: [ROOT_PATH],
      runs: "the type check",
      signs: [],
      table: "typescript",
    },
    path: PRESET_PATH,
    preset: "typescript",
    root: rootConfigFor(PRESET_PATH),
    source: new URL("../../../presets/tsconfig.json", import.meta.url),
  });

/** A matching name alone cannot make another compiler project a preset. */
export const inheritedPreset = async (
  root: string
): Promise<string | undefined> => {
  const preset = path.join(root, PRESET_PATH);
  if ((await realpath(preset).catch(() => null)) !== preset) {
    return undefined;
  }
  const results = await tsconfigPreset().check({
    package: ".",
    paths: [ROOT_PATH, PRESET_PATH],
    root,
  });
  return results.length === 2 &&
    results.every((file) => file.status === "passed")
    ? PRESET_PATH
    : undefined;
};
