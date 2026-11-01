// The Raycast commands' way to Dispatch, against Dispatch's own server (server/index.js), as the app runs it.
import { mkdtempSync, writeFileSync } from "node:fs";
import { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
// @ts-expect-error: the server is plain JavaScript
import { saveAccount } from "../../server/accounts/accounts.ts";
// @ts-expect-error: the server is plain JavaScript
import { startServer } from "../../server/index.ts";
import { ask, DispatchError, linkTo } from "./dispatch";

const dir = mkdtempSync(join(tmpdir(), "dispatch-raycast-"));
const file = join(dir, "shortcuts.json");
let server: Server;
let url: string;
let key: string;

beforeAll(async () => {
  const listen = vi.spyOn(Server.prototype, "listen");
  const started = await startServer({ port: 0, token: "window-token", staticDir: dir });
  server = listen.mock.contexts[0] as Server;
  listen.mockRestore();
  url = new URL(started.url).origin;
  key = started.shortcutsKey;
  saveAccount({
    kind: "password",
    name: "Me",
    email: "me@example.com",
    username: "me@example.com",
    imap: { host: "imap.example.com", port: 993 },
    smtp: { host: "smtp.example.com", port: 465 },
  });
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const tell = (connection: object) => writeFileSync(file, JSON.stringify(connection));

describe("asking Dispatch", () => {
  it("asks where shortcuts.json says, with its key", async () => {
    tell({ url, key, written: 1 });
    expect(await ask("accounts", {}, { file })).toEqual({ accounts: [{ id: "me@example.com", name: "Me" }] });
  });

  it("says what Dispatch says is wrong", async () => {
    tell({ url, key, written: 1 });
    await expect(ask("find", { q: "" }, { file })).rejects.toThrow("Say what to search for.");
  });

  it("opens Dispatch when the file is from one that quit, and asks once it has written it again", async () => {
    tell({ url, key: "an old key", written: 1 });
    const launch = vi.fn(async () => void setTimeout(() => tell({ url, key, written: 2 }), 300));
    expect(await ask("accounts", {}, { file, launch })).toEqual({ accounts: [{ id: "me@example.com", name: "Me" }] });
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("gives up when Dispatch doesn't come, and leaves it closed where asked to", async () => {
    tell({ url: "http://127.0.0.1:9", key, written: 1 });
    const launch = vi.fn(async () => {});
    await expect(ask("accounts", {}, { file, launch, wait: 600 })).rejects.toThrow(
      "Dispatch did not answer. Open it, and try again.",
    );
    expect(launch).toHaveBeenCalledTimes(1);
    await expect(ask("accounts", {}, { file, launch: null })).rejects.toThrow(DispatchError);
    expect(launch).toHaveBeenCalledTimes(1);
  });
});

describe("links", () => {
  it("opens with the fields given, leaving out the empty ones", () => {
    expect(linkTo("compose", { to: "anna@example.com", subject: "Lunch on Friday?", cc: "", from: undefined })).toBe(
      "dispatch://compose?to=anna%40example.com&subject=Lunch+on+Friday%3F",
    );
    expect(linkTo("open")).toBe("dispatch://open");
  });
});
