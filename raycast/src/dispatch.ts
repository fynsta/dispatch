// How the Raycast commands reach Dispatch, as its actions in Shortcuts do (native/shortcuts/Dispatch.swift). What opens
// something goes as a dispatch: link, and Dispatch opens it in its window. What reads asks Dispatch's local server with
// the key it gives these alone: Dispatch writes its address and that key to shortcuts.json in its data folder while it
// runs, and the server answers that key only under /api/shortcuts/, which reads and sends nothing (server/shortcuts.js).
// Where Dispatch isn't running, it is opened behind the app in front, and asked once it has written the file again.

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** A message as the server gives it: `link` is the dispatch: link that opens its conversation. */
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

/** An account, by the address the server and links take. */
export type Account = { id: string; name: string };

type Connection = { url: string; key: string; written?: number };

export const CONNECTION = join(homedir(), "Library", "Application Support", "Dispatch", "shortcuts.json");

/**
 * How `ask` goes about it: `launch` null leaves Dispatch closed, as the menu bar does, which asks every few minutes;
 * tests give another shortcuts.json, another way to open Dispatch, and how long to wait for it.
 */
export type Options = { file?: string; launch?: (() => Promise<void>) | null; wait?: number };

export class DispatchError extends Error {}

const NOT_RUNNING = "Dispatch did not answer. Open it, and try again.";
const CLOSED = "Dispatch isn't running.";

/** The dispatch: link for `what`, such as `compose` with its fields; fields without a value are left out. */
export function linkTo(what: string, fields: Record<string, string | undefined> = {}): string {
  const query = new URLSearchParams(
    Object.entries(fields).filter((entry): entry is [string, string] => Boolean(entry[1])),
  );
  const text = query.toString();
  return `dispatch://${what}${text ? `?${text}` : ""}`;
}

/** What the server answers to GET /api/shortcuts/`path`. */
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

/** The answer, or undefined where nothing listens at the address, as when Dispatch quit without removing the file. */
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
  // A key from a Dispatch that has since quit, and another that runs on the same port.
  if (response.status === 401) return undefined;
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  if (!response.ok) throw new DispatchError(body?.error ?? "Dispatch could not answer.");
  return body as T;
}

/** Opens Dispatch behind the app in front, and waits for it to say where it listens, for at most `wait` ms. */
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
