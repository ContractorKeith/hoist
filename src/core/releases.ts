import type { Store } from "../store/interface";

export function nextReleaseNumber(
  store: Store,
  appId: number,
  branch: string,
): number {
  return store.latestReleaseNumber(appId, branch) + 1;
}
