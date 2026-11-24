import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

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

export type Options = { file?: string; launch?: (() => Promise<void>) | null; wait?: number };

export class DispatchError extends Error {}

const NOT_RUNNING = "Dispatch did not answer. Open it, and try again.";
const CLOSED = "Dispatch isn't running.";

export function linkTo(what: string, fields: Record<string, string | undefined> = {}): string {
  const query = new URLSearchParams(
    Object.entries(fields).filter((entry): entry is [string, string] => Boolean(entry[1])),
  );
  const text = query.toString();
  return `dispatch://${what}${text ? `?${text}` : ""}`;
}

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
  if (response.status === 401) return undefined;
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  if (!response.ok) throw new DispatchError(body?.error ?? "Dispatch could not answer.");
  return body as T;
}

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
