import path from "node:path";

/**
 * Installs the lint and formatter packages a kept preset's root config
 * imports, as far as the preset check looks: a manifest with a version.
 */
export const installTools = async (root: string): Promise<void> => {
  await Promise.all(
    ["oxlint", "oxfmt"].map((name) =>
      Bun.write(
        path.join(root, "node_modules", name, "package.json"),
        JSON.stringify({ name, version: "1.0.0" })
      )
    )
  );
};
