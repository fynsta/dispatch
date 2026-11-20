// How the Raycast commands reach Dispatch; the Shortcuts actions work the same way (native/shortcuts/Dispatch.swift).
// Opening something goes through a dispatch: link. Reading asks Dispatch's local server with a key meant only for this:
// while running, Dispatch writes its address and that key to shortcuts.json in its data folder, and the server accepts
// the key only under /api/shortcuts/, which cannot change or send anything (server/system/shortcuts.ts).
// When Dispatch isn't running, it is opened behind the frontmost app and asked again once it rewrites the file.

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * A message as the server returns it (`ShortcutsMessage` in server/api/desktop.d.ts, which Raycast's store can't import);
 * `link` is the dispatch: link that opens its conversation.
 */
export type Message = {
  link: string;
  subject: string;
  from: string;
  address: string;
  to: string[];
  date: string;
  preview: string;
  unread: boolean;
  starred: boolean;
  account: string;
  messageId: string;
};

export type Account = { id: string; name: string };

type Connection = { url: string; key: string; written?: number };

export const CONNECTION = join(homedir(), "Library", "Application Support", "Dispatch", "shortcuts.json");

/** Options for `ask`. `launch: null` never starts Dispatch (the menu bar item); tests override all three. */
export type Options = { file?: string; launch?: (() => Promise<void>) | null; wait?: number };

export class DispatchError extends Error {}

const NOT_RUNNING = "Dispatch did not answer. Open it, and try again.";
const CLOSED = "Dispatch isn't running.";

/** The dispatch: link for `what` (such as `compose`) with `fields` as its query; empty fields are omitted. */
export function linkTo(what: string, fields: Record<string, string | undefined> = {}): string {
  const query = new URLSearchParams(
    Object.entries(fields).filter((entry): entry is [string, string] => Boolean(entry[1])),
  );
  const text = query.toString();
  return `dispatch://${what}${text ? `?${text}` : ""}`;
}

/** Returns the server's answer to GET /api/shortcuts/`path`. */
export async function ask<T>(
  path: string,
  query: Record<string, string | undefined> = {},
  options: Options = {},
): Promise<T> {
  const file = options.file ?? CONNECTION;
  const known = await connection(file);
  if (known) {
    const answer = await askAt<T>(known, path, query);
    if (answer !== undefined) return answer;
  }
  const opened = await openedAfter(known?.written, file, options);
  const answer = await askAt<T>(opened, path, query);
  if (answer === undefined) throw new DispatchError(NOT_RUNNING);
  return answer;
}

/** Returns undefined when nothing listens at the address, e.g. Dispatch quit without removing the file. */
async function askAt<T>(
  connection: Connection,
  path: string,
  query: Record<string, string | undefined>,
): Promise<T | undefined> {
  const url = new URL(`/api/shortcuts/${path}`, connection.url);
  for (const [name, value] of Object.entries(query)) if (value !== undefined) url.searchParams.set(name, value);
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { "x-dispatch-shortcuts": connection.key },
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return undefined;
  }
  // Stale key: the Dispatch that wrote it quit, and another process now uses the port.
  if (response.status === 401) return undefined;
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  if (!response.ok) throw new DispatchError(body?.error ?? "Dispatch could not answer.");
  return body as T;
}

/** Opens Dispatch in the background and waits up to `wait` ms for it to rewrite the connection file. */
async function openedAfter(
  before: number | undefined,
  file: string,
  { launch = openDispatch, wait = 20_000 }: Options,
): Promise<Connection> {
  if (launch === null) throw new DispatchError(CLOSED);
  await launch().catch(() => {});
  for (let waited = 0; waited < wait; waited += 250) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    const now = await connection(file);
    if (now && now.written !== before) return now;
  }
  throw new DispatchError(NOT_RUNNING);
}

async function connection(file: string): Promise<Connection | null> {
  try {
    const found = JSON.parse(await readFile(file, "utf8"));
    return typeof found?.url === "string" && typeof found?.key === "string" ? found : null;
  } catch {
    return null;
  }
}

const openDispatch = () =>
  new Promise<void>((resolve, reject) =>
    execFile("open", ["-g", "-b", "com.fynsta.dispatch"], (error) => (error ? reject(error) : resolve())),
  );
