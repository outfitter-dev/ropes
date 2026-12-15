import { lycheeAdapter } from "../../core/src/adapters/lychee/adapter.ts";

export const CONFIG = `pilot = 0
include = ["**/*.md"]
[markdown]
links = true
preset = false
[toml]
enabled = false
`;

const { descriptor } = lycheeAdapter();

interface LocalLinkTestSupport {
  readonly ready: boolean;
  readonly reason?: string;
}

/** Match the runner's platform check before deciding whether engine tests can run. */
export const localLinkTestSupport = (
  platform: string = process.platform,
  onPath: boolean = Bun.which(descriptor.tool) !== null
): LocalLinkTestSupport => {
  if (!descriptor.platforms.some((supported) => supported === platform)) {
    return {
      ready: false,
      reason: `${descriptor.tool} does not run on ${platform}`,
    };
  }
  return onPath
    ? { ready: true }
    : { ready: false, reason: `${descriptor.tool} is not on PATH` };
};

export const requireLocalLinkEngine = (purpose: string): boolean => {
  const support = localLinkTestSupport();
  if (!support.ready) {
    console.warn(`skipped: ${support.reason}, so ${purpose}`);
  }
  return support.ready;
};
