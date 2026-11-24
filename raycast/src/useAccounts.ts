import { useCachedPromise } from "@raycast/utils";
import { Account, ask } from "./dispatch";

export function useAccounts() {
  const { data } = useCachedPromise(async () => (await ask<{ accounts: Account[] }>("accounts")).accounts, [], {
    keepPreviousData: true,
  });
  return data;
}
