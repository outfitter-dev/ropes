import { lstat, readFile } from "node:fs/promises";
import path from "node:path";

// Inspect each segment before applying later ".." components. Normalizing
// first could erase an intervening link or a trip outside the checkout.
export const inventoryFile = async (
  root: string,
  directory: string,
  file: string
) => {
  if (file.startsWith("/") || file.includes("\\")) {
    return null;
  }
  const parts = directory ? directory.split("/") : [];
  const segments = file.split("/");
  const name = segments.pop();
  if (name === undefined || name === "" || name === "." || name === "..") {
    return null;
  }
  try {
    for (const segment of segments) {
      if (segment === "..") {
        if (parts.pop() === undefined) {
          return null;
        }
      } else if (segment && segment !== ".") {
        parts.push(segment);
        // Each parent must be a real directory before we inspect its child.
        const parent = await lstat(path.join(root, ...parts));
        if (!parent.isDirectory()) {
          return null;
        }
      }
    }
    const location = path.join(root, ...parts, name);
    const entry = await lstat(location);
    if (!entry.isFile()) {
      return null;
    }
    return {
      directory: parts.join("/"),
      source: [...parts, name].join("/"),
      text: await readFile(location, "utf-8"),
    };
  } catch {
    return null;
  }
};
