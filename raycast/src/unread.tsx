// Menu bar item: the unread count (same as the Dock badge) and the newest unread messages, each opening its
// conversation in Dispatch. Raycast refreshes on package.json's interval and never launches Dispatch to do so.

import { Icon, MenuBarExtra, open } from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { ask, linkTo, Message } from "./dispatch";

const SHOWN = "10";

export default function Unread() {
  const { data, isLoading, error } = usePromise(async () => {
    const [{ unread }, { messages }] = await Promise.all([
      ask<{ unread: number }>("unread", {}, { launch: null }),
      ask<{ messages: Message[] }>("find", { q: "is:unread in:inbox", limit: SHOWN }, { launch: null }),
    ]);
    return { unread, messages };
  });

  return (
    <MenuBarExtra
      icon={Icon.Envelope}
      title={data?.unread ? String(data.unread) : undefined}
      tooltip="Unread in Dispatch"
      isLoading={isLoading}
    >
      {error && <MenuBarExtra.Item title="Dispatch could not answer" subtitle={error.message} />}
      {data && !data.messages.length && <MenuBarExtra.Item title="Nothing unread" />}
      <MenuBarExtra.Section>
        {data?.messages.map((m) => (
          <MenuBarExtra.Item
            key={m.link}
            title={m.subject || "(no subject)"}
            subtitle={m.from}
            onAction={() => open(m.link)}
          />
        ))}
      </MenuBarExtra.Section>
      <MenuBarExtra.Section>
        <MenuBarExtra.Item title="Open Inbox" icon={Icon.Tray} onAction={() => open(linkTo("open"))} />
      </MenuBarExtra.Section>
    </MenuBarExtra>
  );
}
