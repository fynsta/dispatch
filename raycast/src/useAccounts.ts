import { useCachedPromise } from "@raycast/utils";
import { Account, ask } from "./dispatch";

/** Dispatch's accounts, kept from the last time while they are asked again. */
export function useAccounts() {
  const { data } = useCachedPromise(async () => (await ask<{ accounts: Account[] }>("accounts")).accounts, [], {
    keepPreviousData: true,
  });
  return data;
}
