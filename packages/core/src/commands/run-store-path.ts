import { createHash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

import {
  discoverRoot,
  enclosingCheckout,
  toRootRelative,
} from "../config/root.ts";

export const sha256Hex = (input: string): string =>
  createHash("sha256").update(input).digest("hex");

const stateBaseCandidates = (
  env: Readonly<Record<string, string | undefined>>
): string[] => {
  const explicit = env.ROPES_STATE_HOME;
  if (explicit !== undefined && explicit !== "") {
    return [explicit];
  }
  const out: string[] = [];
  const xdg = env.XDG_STATE_HOME;
  if (xdg !== undefined && xdg !== "") {
    out.push(path.join(xdg, "ropes"));
  }
  const home = env.HOME ?? homedir();
  if (path.isAbsolute(home)) {
    out.push(path.join(home, ".local", "state", "ropes"));
  }
  return out;
};

const ancestorsOf = (target: string): string[] => {
  const list: string[] = [];
  let probe = path.resolve(target);
  while (true) {
    list.push(probe);
    const parent = path.dirname(probe);
    if (parent === probe) {
      break;
    }
    probe = parent;
  }
  return list;
};

/**
 * Verifies a candidate path and its existing ancestors resolve strictly
 * outside the checkout boundary (reusing the stand-in directory safety model).
 */
export const isOutsideCheckout = async (
  checkout: string,
  target: string
): Promise<boolean> => {
  if (!path.isAbsolute(target)) {
    return false;
  }
  const direct = await toRootRelative(checkout, checkout, target);
  if (direct.ok) {
    return false;
  }
  const checks = await Promise.all(
    ancestorsOf(target).map(async (probe) => {
      const info = await lstat(probe).catch(() => null);
      if (info === null) {
        return true;
      }
      const resolved = await realpath(probe).catch(() => null);
      if (resolved === null) {
        return false;
      }
      const inside = await toRootRelative(checkout, checkout, resolved);
      return !inside.ok;
    })
  );
  return checks.every(Boolean);
};

/**
 * Resolves the worktree-scoped out-of-tree run directory.
 * Returns an error reason if no safe out-of-tree state directory is available.
 */
export const resolveRunsDir = async (
  worktreeRoot: string,
  env: Readonly<Record<string, string | undefined>> = Bun.env
): Promise<
  | { readonly canonicalRoot: string; readonly dir: string; readonly ok: true }
  | { readonly ok: false; readonly reason: string }
> => {
  const canonicalRoot = await realpath(worktreeRoot).catch(() =>
    path.resolve(worktreeRoot)
  );
  const checkout = await enclosingCheckout(canonicalRoot);
  const discovered = await discoverRoot(canonicalRoot, {
    inspectPolicy: false,
  });
  const worktreeKey = discovered.ok ? discovered.value.vcsRoot : canonicalRoot;
  const key = sha256Hex(worktreeKey).slice(0, 16);
  const candidates = stateBaseCandidates(env);
  if (candidates.length === 0) {
    return {
      ok: false,
      reason:
        "no absolute state directory configured ($ROPES_STATE_HOME, $XDG_STATE_HOME, or $HOME)",
    };
  }
  const evaluated = await Promise.all(
    candidates.map(async (base) => {
      const target = path.join(base, "runs", key);
      const [safeBase, safeTarget] = await Promise.all([
        isOutsideCheckout(checkout, base),
        isOutsideCheckout(checkout, target),
      ]);
      return safeBase && safeTarget ? target : null;
    })
  );
  const chosen = evaluated.find((entry) => entry !== null);
  if (chosen !== undefined) {
    return { canonicalRoot, dir: chosen, ok: true };
  }
  return {
    ok: false,
    reason:
      "state directory resolves inside the repository checkout; run reports must stay outside the checkout",
  };
};
