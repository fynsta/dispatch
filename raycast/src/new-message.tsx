// New Message: opens Dispatch's composer prefilled with these fields; sending happens there.

import { Action, ActionPanel, closeMainWindow, Form, Icon, open } from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { Account, ask, linkTo } from "./dispatch";

type Fields = { to: string; cc: string; subject: string; body: string; from: string };

export default function NewMessage() {
  const { data: accounts } = useCachedPromise(
    async () => (await ask<{ accounts: Account[] }>("accounts")).accounts,
    [],
    { keepPreviousData: true },
  );

  async function write(fields: Fields) {
    await open(
      linkTo("compose", {
        to: fields.to,
        cc: fields.cc,
        subject: fields.subject,
        body: fields.body,
        from: fields.from || undefined,
      }),
    );
    await closeMainWindow();
  }

  return (
    <Form
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Write in Dispatch" icon={Icon.Envelope} onSubmit={write} />
        </ActionPanel>
      }
    >
      <Form.TextField id="to" title="To" placeholder="anna@example.com, ben@example.com" />
      <Form.TextField id="cc" title="Cc" />
      <Form.TextField id="subject" title="Subject" />
      <Form.TextArea id="body" title="Message" />
      {(accounts?.length ?? 0) > 1 && (
        <Form.Dropdown id="from" title="From" storeValue>
          {accounts?.map((a) => (
            <Form.Dropdown.Item key={a.id} title={a.name === a.id ? a.id : `${a.name} <${a.id}>`} value={a.id} />
          ))}
        </Form.Dropdown>
      )}
    </Form>
  );
}
