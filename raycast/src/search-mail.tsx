// Search Mail: what a search in Gmail's words finds in Dispatch, newest first, as you type; with nothing typed, what is
// unread. ↵ opens a conversation in Dispatch; the dropdown keeps the search to one account.

import { Action, ActionPanel, Color, Icon, Keyboard, List, open, showToast, Toast } from "@raycast/api";
import { useCachedPromise, usePromise } from "@raycast/utils";
import { useState } from "react";
import { Account, ask, Message } from "./dispatch";

const LIMIT = "50";

export default function SearchMail() {
  const [text, setText] = useState("");
  const [account, setAccount] = useState("");
  const query = text.trim() || "is:unread";
  const { data: accounts } = useCachedPromise(
    async () => (await ask<{ accounts: Account[] }>("accounts")).accounts,
    [],
    { keepPreviousData: true },
  );
  const { data, isLoading, error } = usePromise(
    async (q: string, from: string) =>
      (await ask<{ messages: Message[] }>("find", { q, account: from || undefined, limit: LIMIT })).messages,
    [query, account],
  );
  const several = (accounts?.length ?? 0) > 1;

  return (
    <List
      isLoading={isLoading}
      onSearchTextChange={setText}
      throttle
      searchBarPlaceholder="Search mail, such as from:anna has:attachment"
      searchBarAccessory={
        several ? (
          <List.Dropdown tooltip="Account" storeValue onChange={setAccount}>
            <List.Dropdown.Item title="All Accounts" value="" />
            {accounts?.map((a) => (
              <List.Dropdown.Item key={a.id} title={a.name} value={a.id} />
            ))}
          </List.Dropdown>
        ) : undefined
      }
    >
      {error ? (
        <List.EmptyView icon={Icon.Warning} title="Dispatch could not answer" description={error.message} />
      ) : (
        <List.EmptyView icon={Icon.Envelope} title={text.trim() ? "Nothing found" : "Nothing unread"} />
      )}
      <List.Section title={text.trim() ? "Found" : "Unread"} subtitle={data ? String(data.length) : undefined}>
        {data?.map((m) => (
          <List.Item
            key={m.link}
            icon={m.unread ? { source: Icon.CircleFilled, tintColor: Color.Blue } : Icon.Envelope}
            title={m.subject || "(no subject)"}
            subtitle={m.from}
            accessories={[
              ...(m.starred ? [{ icon: { source: Icon.Star, tintColor: Color.Yellow } }] : []),
              ...(several ? [{ tag: m.account }] : []),
              { date: new Date(m.date), tooltip: new Date(m.date).toLocaleString() },
            ]}
            actions={
              <ActionPanel>
                <Action title="Open in Dispatch" icon={Icon.Envelope} onAction={() => opening(m.link)} />
                <Action.CopyToClipboard title="Copy Link" content={m.link} shortcut={Keyboard.Shortcut.Common.Copy} />
                <Action.CopyToClipboard title="Copy Message-ID" content={m.messageId} />
              </ActionPanel>
            }
          />
        ))}
      </List.Section>
    </List>
  );
}

async function opening(link: string) {
  try {
    await open(link);
  } catch (error) {
    await showToast({ style: Toast.Style.Failure, title: "Dispatch could not be opened", message: String(error) });
  }
}
