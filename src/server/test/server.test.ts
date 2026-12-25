import { existsSync } from "node:fs";
import { eq } from "drizzle-orm";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import WebSocket from "ws";
import * as Y from "yjs";
import {
  callOf,
  DIAGRAM_SOURCES,
  diagramSource,
  importOf,
  importPlace,
} from "../../shared/diagrams.js";
import { filesMap, fileText, listFiles, mainFile, singleDiff } from "../../shared/doc.js";
import type {
  CompletionItem,
  Library,
  ServerEvent,
  VersionDetail,
  VersionInfo,
} from "../../shared/protocol.js";
import { project, session, user } from "../db/schema/index.js";
import { hashOf } from "../projects/content.js";
import { Projects } from "../projects/service.js";
import { connectAgent, openEditor, startServer, type TestServer, until } from "./harness.js";

// Compiling is covered next to its code. This is about the way to the editor.
const hasLatex = Boolean(process.env.REQUIRE_LATEX) || existsSync("/usr/bin/latexmk");
let s: TestServer;
let ada: Awaited<ReturnType<TestServer["user"]>>;
let bob: Awaited<ReturnType<TestServer["user"]>>;
beforeAll(async () => {
  s = await startServer();
  ada = await s.user("Ada");
  bob = await s.user("Bob");
});
afterAll(() => s.stop());

const DOC = `#set document(title: "Übung 3: Wärme/Leitung")\n= Einleitung\nHallo Welt.\n`;
async function create(files: Record<string, string>, name = "Test") {
  const zip = zipSync(Object.fromEntries(Object.entries(files).map(([p, t]) => [p, strToU8(t)])));
  const res = await ada.api("POST", `/import?name=${encodeURIComponent(name)}`, undefined, zip);
  expect(res.status).toBe(200);
  return ((await res.json()) as { id: string }).id;
}
const textOf = (doc: Y.Doc, path: string) => {
  const f = listFiles(doc).find((x) => x.path === path);
  const t = f && fileText(doc, f.id);
  if (!f || !t) throw new Error(`no ${path}`);
  return { id: f.id, text: t };
};
const cursor = (t: Y.Text, at: number) =>
  Buffer.from(Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(t, at))).toString(
    "base64",
  );

test("an import can say which file is the main one", async () => {
  const zip = zipSync({ "a.typ": strToU8("= A"), "b.typ": strToU8("= B"), "c.txt": strToU8("") });
  const send = (main: string) => ada.api("POST", `/import?name=x&main=${main}`, undefined, zip);
  const res = await send("b.typ");
  expect(res.status).toBe(200);
  const { id } = (await res.json()) as { id: string };
  const editor = await openEditor(s, ada.cookie, id);
  expect(mainFile(editor.doc)?.path).toBe("b.typ");
  editor.ws.close();
  for (const wrong of ["c.txt", "nowhere.typ", "../b.typ"])
    expect((await send(wrong)).status).toBe(422);
});

describe("access", () => {
  test("people without the role, or without a session, stay out", async () => {
    const eve = await s.user("Eve", ["guest"]);
    expect((await eve.api("GET", "/library")).status).toBe(403);
    expect((await fetch(`${s.base}/api/library`)).status).toBe(401);
  });
  test("other sites cannot send requests", async () => {
    const res = await fetch(`${s.base}/api/projects`, {
      method: "POST",
      headers: { cookie: ada.cookie, origin: "https://evil.example" },
      body: "{}",
    });
    expect(res.status).toBe(403);
  });
  test("projects are private until shared, and viewers cannot write", async () => {
    const id = await create({ "main.typ": DOC });
    for (const p of [
      `/projects/${id}`,
      `/projects/${id}/versions`,
      `/projects/${id}/export?format=zip`,
    ])
      expect((await bob.api("GET", p)).status).toBe(404);
    await expect(openEditor(s, bob.cookie, id)).rejects.toThrow();

    const { token } = await ada.json<{ token: string }>("PUT", `/projects/${id}/link`, {
      role: "viewer",
      on: true,
    });
    await bob.json("POST", "/join", { token });
    expect(
      (await bob.api("POST", `/projects/${id}/files`, { path: "x.typ", text: "" })).status,
    ).toBe(403);
    expect(
      (await bob.api("PUT", `/projects/${id}/link`, { role: "editor", on: true })).status,
    ).toBe(403);

    const editor = await openEditor(s, ada.cookie, id);
    const viewer = await openEditor(s, bob.cookie, id);
    textOf(viewer.doc, "main.typ").text.insert(0, "sneaky");
    await viewer.request("format", { fileId: "none" });
    expect(textOf(editor.doc, "main.typ").text.toString()).toBe(DOC);

    // Losing access closes the open editor.
    await ada.json("PUT", `/projects/${id}/members/${bob.id}`, { role: null });
    await until(() => viewer.ws.readyState === WebSocket.CLOSED, "viewer to be closed");
    editor.ws.close();
  });
});

describe("signing in", () => {
  const person = (name: string, email: string, more: object = {}) => ({
    sub: name,
    name,
    email,
    email_verified: true,
    ...more,
  });
  const ROLES = "urn:zitadel:iam:org:project:roles";
  const emails = async () =>
    (await s.db.select({ email: user.email }).from(user)).map((u) => u.email);

  test("the page learns what to offer without a session", async () => {
    const res = await fetch(`${s.base}/api/sign-in-providers`);
    expect(await res.json()).toEqual([
      { id: "zitadel", name: "Zitadel" },
      { id: "oidc", name: "single sign-on" },
    ]);
  });
  test("the allowlist takes domains and addresses, and nobody else leaves a trace", async () => {
    expect((await s.signIn("oidc", person("Cleo", "cleo@example.org"))).me?.name).toBe("Cleo");
    expect((await s.signIn("oidc", person("Gus", "Guest@example.com"))).me?.name).toBe("Gus");
    for (const email of [
      "eve@example.com",
      "eve@sub.example.org",
      "eve@example.org.evil.example",
    ]) {
      const r = await s.signIn("oidc", person(email, email));
      expect(r).toMatchObject({ error: "email_not_allowed", me: null });
      expect(await emails()).not.toContain(email);
    }
  });
  test("an address has to be verified", async () => {
    const r = await s.signIn("oidc", person("Fay", "fay@example.org", { email_verified: false }));
    expect(r).toMatchObject({ error: "email_not_verified", me: null });
    expect(await emails()).not.toContain("fay@example.org");
  });
  test("Zitadel goes by roles, not by the allowlist", async () => {
    const ok = await s.signIn(
      "zitadel",
      person("Zoe", "zoe@elsewhere.example", { [ROLES]: { student: {} } }),
    );
    expect(ok.me?.name).toBe("Zoe");
    const no = await s.signIn("zitadel", person("Zed", "zed@example.org", { [ROLES]: { x: {} } }));
    expect(no).toMatchObject({ error: "missing_role", me: null });
  });
  test("the same verified address is the same person, and either way in is enough", async () => {
    const roles = { [ROLES]: { student: {} } };
    const first = await s.signIn("zitadel", person("Lin", "lin@example.org", roles));
    const second = await s.signIn("oidc", person("Lin2", "lin@example.org"));
    expect(second.me?.id).toBe(first.me?.id);
    // The role goes, the address stays on the list.
    const third = await s.signIn("zitadel", person("Lin", "lin@example.org"));
    expect(third.me?.id).toBe(first.me?.id);
    expect(await second.status()).toBe(200);
  });
  test("an account with an unverified address is not taken over", async () => {
    await s.db.insert(user).values({ name: "Max", email: "max@example.org", emailVerified: false });
    const r = await s.signIn("oidc", person("Max", "max@example.org"));
    expect(r).toMatchObject({ error: "account_not_linked", me: null });
  });
  test("leaving the allowlist ends the access on the next request", async () => {
    const r = await s.signIn("oidc", person("Ivy", "ivy@example.org"));
    expect(await r.status()).toBe(200);
    const { emails } = s.deps.access.policy;
    const all = emails.splice(0, emails.length, "guest@example.com");
    expect(await r.status()).toBe(403);
    emails.splice(0, emails.length, ...all);
    expect(await r.status()).toBe(401);
  });
  test("people are found by name only if not everyone can sign up", async () => {
    const find = async (p: Projects, q: string) => (await p.people(ada.id, q)).map((x) => x.name);
    expect(await find(s.deps.projects, "bo")).toContain("Bob");
    const open = new Projects(s.db, s.deps.rooms, s.deps.starters, s.deps.universe, false);
    for (const q of ["bo", "Bob", "bob@", "%"]) expect(await find(open, q)).toEqual([]);
    expect(await find(open, " Bob@example.org ")).toEqual(["Bob"]);
  });
});

test("settings belong to a person", async () => {
  expect(await ada.json("GET", "/settings")).toEqual({ formatOnSave: false });
  await ada.json("PATCH", "/settings", { formatOnSave: true });
  await ada.json("PATCH", "/settings", { formatOnSave: true });
  expect(await ada.json("GET", "/settings")).toEqual({ formatOnSave: true });
  expect(await bob.json("GET", "/settings")).toEqual({ formatOnSave: false });
});

describe("editing together", () => {
  test("edits reach others, are saved, and survive a restart", async () => {
    const id = await create({ "main.typ": DOC });
    await ada.json("PUT", `/projects/${id}/members/${bob.id}`, { role: "editor" });
    const a = await openEditor(s, ada.cookie, id);
    const b = await openEditor(s, bob.cookie, id);
    textOf(a.doc, "main.typ").text.insert(0, "// A\n");
    textOf(b.doc, "main.typ").text.insert(DOC.length, "Ende.\n");
    await until(
      () =>
        textOf(a.doc, "main.typ").text.toString() === textOf(b.doc, "main.typ").text.toString() &&
        textOf(a.doc, "main.typ").text.toString().includes("Ende."),
      "both to agree",
    );
    const want = textOf(a.doc, "main.typ").text.toString();
    await until(async () => {
      const [p] = await s.db.select().from(project).where(eq(project.id, id));
      const doc = new Y.Doc();
      if (p) Y.applyUpdate(doc, p.state);
      return textOf(doc, "main.typ").text.toString() === want && p?.pendingAuthors.includes("Bob");
    }, "the save");
    a.ws.close();
    b.ws.close();
  });

  test("a save keeps what another server stored in the meantime", async () => {
    const id = await create({ "main.typ": "one\n" });
    await s.deps.rooms.use(id, async (room) => {
      const [p] = await s.db.select().from(project).where(eq(project.id, id));
      const other = new Y.Doc();
      Y.applyUpdate(other, p?.state ?? new Uint8Array());
      textOf(other, "main.typ").text.insert(4, "two\n");
      await s.db
        .update(project)
        .set({ state: Y.encodeStateAsUpdate(other) })
        .where(eq(project.id, id));
      textOf(room.doc, "main.typ").text.insert(0, "zero\n");
      await room.save();
      expect(textOf(room.doc, "main.typ").text.toString()).toBe("zero\none\ntwo\n");
    });
  });

  test("paths from a hostile editor never leave the project", async () => {
    const id = await create({ "main.typ": "x" });
    const a = await openEditor(s, ada.cookie, id);
    for (const path of ["../../evil.typ", "/etc/x.typ", "a/../../b.typ", "main.typ/x.typ"]) {
      const f = new Y.Map<unknown>();
      f.set("path", path);
      f.set("kind", "text");
      f.set("text", new Y.Text("bad"));
      filesMap(a.doc).set(crypto.randomUUID(), f);
    }
    await until(() => a.ws.readyState === WebSocket.CLOSED, "the editor to be closed");
    await s.deps.rooms.use(id, (room) => {
      expect(filesMap(room.doc).size).toBe(1);
      expect(room.files().map((f) => f.path)).toEqual(["main.typ"]);
    });
  });

  test("a broken request ends only its own connection", async () => {
    const id = await create({ "main.typ": "x" });
    const a = await openEditor(s, ada.cookie, id);
    a.ws.send("null");
    await until(() => a.ws.readyState === WebSocket.CLOSED, "the editor to be closed");
    const b = await openEditor(s, ada.cookie, id);
    expect((await b.request("complete", null)).error).toBeTruthy();
    b.ws.close();
  });

  test("text from someone who may only view by now is not confirmed", async () => {
    const id = await create({ "main.typ": "x" });
    const dan = await s.user("Dan");
    await ada.json("PUT", `/projects/${id}/members/${dan.id}`, { role: "viewer" });
    const d = await openEditor(s, dan.cookie, id);
    expect((await d.request("sync", null)).error).toBeUndefined();
    textOf(d.doc, "main.typ").text.insert(0, "written offline");
    expect((await d.request("sync", null)).error).toBeTruthy();
    d.ws.close();
  });

  test("a new file is stored even if someone types right after", async () => {
    const id = await create({ "main.typ": "x" });
    const a = await openEditor(s, ada.cookie, id);
    await ada.json("POST", `/projects/${id}/files`, { path: "neu.typ", text: "" });
    textOf(a.doc, "main.typ").text.insert(0, "y");
    await until(
      async () => {
        const [p] = await s.db.select().from(project).where(eq(project.id, id));
        const doc = new Y.Doc();
        if (p) Y.applyUpdate(doc, p.state);
        return listFiles(doc).some((f) => f.path === "neu.typ");
      },
      "the new file",
      900,
    );
    a.ws.close();
  });

  test("of two uploads at once, none overwrites the other unseen", async () => {
    const id = await create({ "main.typ": "x", "a.png": "\u0001" });
    const by = { userId: ada.id, label: "Ada" };
    const put = (n: number) =>
      s.deps.rooms.use(id, (r) =>
        s.deps.projects.upload(r, by, "a.png", new Uint8Array(100_000).fill(n)),
      );
    const done = await Promise.allSettled([put(1), put(2)]);
    expect(done.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  test("signing out ends open editors", async () => {
    const id = await create({ "main.typ": "x" });
    const cid = await s.user("Cid");
    await ada.json("PUT", `/projects/${id}/members/${cid.id}`, { role: "editor" });
    const c = await openEditor(s, cid.cookie, id);
    await s.db.delete(session).where(eq(session.userId, cid.id));
    expect((await c.event("closed")).reason).toBe("You signed out.");
  });

  test("a project stays open until it is stored", async () => {
    const id = await create({ "main.typ": "x" });
    const rooms = s.deps.rooms as unknown as {
      rooms: Map<string, { holds: number }>;
      close(id: string, entry: unknown): Promise<void>;
    };
    const room = await s.deps.rooms.use(id, (r) => r);
    // The first picture of a new project is still being drawn.
    await until(() => rooms.rooms.get(id)?.holds === 0, "nobody to use the project");
    const save = vi.spyOn(room, "save").mockRejectedValueOnce(new Error("no database"));
    textOf(room.doc, "main.typ").text.insert(1, "y");
    await rooms.close(id, rooms.rooms.get(id));
    expect(await s.deps.rooms.peek(id)).toBe(room);
    save.mockRestore();
    await rooms.close(id, rooms.rooms.get(id));
    expect(rooms.rooms.has(id)).toBe(false);
    await s.deps.rooms.use(id, (r) => expect(textOf(r.doc, "main.typ").text.toString()).toBe("xy"));
  });
});

describe("language server", () => {
  test("completions, errors and the preview", async () => {
    const id = await create({ "main.typ": "#let mywidget = 1\n#mywi\n" });
    const a = await openEditor(s, ada.cookie, id);
    const hello = await a.event("hello");
    const broken = await a.event("diagnostics", (e) => e.items.length > 0);
    expect(broken.items[0]).toMatchObject({ severity: "error", path: "main.typ" });

    const { id: fileId, text } = textOf(a.doc, "main.typ");
    const at = text.toString().indexOf("#mywi\n") + 5;
    const { result } = await a.request("complete", { fileId, pos: cursor(text, at) });
    const item = (result as CompletionItem[]).find((c) => c.label === "mywidget");
    expect(item).toMatchObject({ insert: "mywidget", before: 4, after: 0 });

    text.insert(at, "dget");
    await until(
      () => a.events.findLast((e) => e.event === "diagnostics")?.items.length === 0,
      "no errors",
    );

    const ready = await a.event("preview", (e) => e.state === "ready");
    expect(ready.key).toBeTruthy();
    const page = await ada.api("GET", `/projects/${id}/preview?connection=${hello.connection}`);
    expect(page.headers.get("content-security-policy")).toContain("sandbox allow-scripts");
    const html = await page.text();
    const url = /new URL\("(ws:[^"]+)"\)/.exec(html)?.[1] ?? "";
    const preview = new WebSocket(url);
    const first = await new Promise<string>((resolve, reject) => {
      preview.on("open", () => preview.send("current"));
      preview.on("message", (d: Buffer) => {
        const kind = d.subarray(0, 7).toString();
        if (kind === "diff-v1" || kind.startsWith("new,")) resolve(kind);
      });
      preview.on("error", reject);
    });
    expect(first).toBeTruthy();
    // Without the ticket there is no preview.
    const bad = new WebSocket(`${url.slice(0, -3)}abc`);
    await new Promise((r) => bad.on("error", r));
    a.ws.close();
    await until(
      () => preview.readyState === WebSocket.CLOSED,
      "the preview to close with the editor",
    );
  });

  test("an error in a package is shown where the document caused it", async () => {
    const id = await create({
      "main.typ": 'Hi\n#import "@preview/tiago:0.1.0"\n#tiago.render(read("a.d2"))\n',
      "a.d2": "a -> {",
    });
    const a = await openEditor(s, ada.cookie, id);
    const { items } = await a.event("diagnostics", (e) => e.items.length > 0);
    expect(items).toMatchObject([{ path: "main.typ", from: { line: 2 }, severity: "error" }]);
    expect(items[0]?.fileId).toBe(textOf(a.doc, "main.typ").id);
    a.ws.close();
  });

  test("a new file is there for the text that uses it", async () => {
    const id = await create({ "main.typ": "Hi\n" });
    const a = await openEditor(s, ada.cookie, id);
    await a.event("preview", (e) => e.state === "ready");
    await ada.json("POST", `/projects/${id}/files`, { path: "neu/a.typ", text: "#let x = 1" });
    textOf(a.doc, "main.typ").text.insert(0, '#import "neu/a.typ": x\n');
    await ada.json("POST", `/projects/${id}/move`, { from: "neu", to: "alt" });
    textOf(a.doc, "main.typ").text.insert(0, "#nope\n");
    // Everything before the last edit has been compiled without a complaint.
    const { items } = await a.event("diagnostics", (e) => e.items.length > 0);
    expect(items.map((i) => i.message)).toEqual(["unknown variable: nope"]);
    a.ws.close();
  });

  test("draws code with the project's files, and leaves nothing behind", async () => {
    const id = await create({ "main.typ": DOC, "parts/size.typ": "#let size = 40pt" });
    const a = await openEditor(s, ada.cookie, id);
    const draw = (source: string, folder = "parts") =>
      a.request("draw", { folder, source }).then((r) => r.result ?? r.error);
    const page = "#set page(width: auto, height: auto, margin: 0pt)\n";
    expect(await draw(`#import "size.typ": size\n${page}#square(size: size)`)).toEqual({
      svg: expect.stringMatching(/^<svg[^>]* width="40pt"/),
    });
    expect(await draw(`${page}#nope`)).toEqual({
      error: expect.stringContaining("unknown variable: nope"),
    });
    expect(await draw(page, "../other")).toBe("not a folder");
    expect(await Promise.all([draw(page), draw(page)])).toContain("one drawing at a time");
    const { files } = await ada.json<{ files: unknown[] }>("GET", `/projects/${id}`);
    expect(JSON.stringify(files ?? [])).not.toContain("galley-");

    const { token } = await ada.json<{ token: string }>("PUT", `/projects/${id}/link`, {
      role: "viewer",
      on: true,
    });
    await bob.json("POST", "/join", { token });
    const viewer = await openEditor(s, bob.cookie, id);
    expect((await viewer.request("draw", { folder: "", source: "x" })).error).toBeTruthy();
    a.ws.close();
    viewer.ws.close();
  });

  test("formatting returns the new text", async () => {
    const id = await create({ "main.typ": "#let  a=1\n" });
    const a = await openEditor(s, ada.cookie, id);
    await a.event("preview", (e) => e.state === "ready");
    const { result } = await a.request("format", { fileId: textOf(a.doc, "main.typ").id });
    expect(result).toEqual({ base: "#let  a=1\n", text: "#let a = 1\n" });
    a.ws.close();
  });
});

describe.skipIf(!hasLatex)("latex documents", () => {
  const doc = (body: string, head = "") =>
    `\\documentclass{article}\n${head}\n\\begin{document}\n${body}\n\\end{document}\n`;
  /** What the preview of an editor gets: PDFs, and places to jump to. */
  async function openPreview(id: string, connection: string) {
    const page = await ada.api("GET", `/projects/${id}/preview?connection=${connection}`);
    expect(page.headers.get("content-security-policy")).toContain("sandbox allow-scripts");
    const setup = /id="setup">(.*?)<\/script>/.exec(await page.text())?.[1] ?? "";
    const { base, socket } = JSON.parse(setup) as { base: string; socket: string };
    const pdfs: Buffer[] = [];
    const places: { page: number; y: number }[] = [];
    const ws = new WebSocket(socket);
    ws.on("message", (d: Buffer, binary) =>
      binary ? pdfs.push(d) : places.push(JSON.parse(d.toString())),
    );
    await until(() => pdfs.length, "the first PDF");
    return { ws, base, pdfs, places };
  }

  test("are shown while they are written, and lead back to the source", async () => {
    const id = await create({
      "main.tex": doc("First words here.\n\n\\newpage\n\\input{parts/two}"),
      "parts/two.tex": "\\section{Second}\nNumbers and letters.\n",
    });
    const a = await openEditor(s, ada.cookie, id);
    const hello = await a.event("hello");
    expect(hello.latex).toBe(true);
    await a.event("preview", (e) => e.state === "ready");
    const view = await openPreview(id, hello.connection);
    expect(view.pdfs[0]?.subarray(0, 5).toString()).toBe("%PDF-");
    const viewer = await fetch(`${view.base}pdf.mjs`);
    expect(viewer.headers.get("content-type")).toContain("javascript");
    expect(viewer.headers.get("access-control-allow-origin")).toBe("*");

    // From the source to the page, and back from there.
    const two = textOf(a.doc, "parts/two.tex");
    const at = two.text.toString().indexOf("letters");
    await a.request("reveal", { fileId: two.id, pos: cursor(two.text, at) });
    const place = await until(() => view.places[0], "a place on the page");
    expect(place).toMatchObject({ page: 2, x: expect.any(Number), width: expect.any(Number) });
    view.ws.send(JSON.stringify({ page: 2, x: 200, y: place.y + 5, word: "letters" }));
    expect(await a.event("goto")).toMatchObject({ fileId: two.id, line: 1, character: 12 });

    // A change arrives by itself.
    const main = textOf(a.doc, "main.tex");
    main.text.insert(main.text.toString().indexOf("First"), "New ");
    await until(() => view.pdfs.length > 1, "the next PDF");
    // Also a file that was missing before.
    main.text.insert(main.text.toString().indexOf("New"), "\\InputIfFileExists{late}{}{} ");
    await a.event("build", (e) => e.running);
    await ada.json("POST", `/projects/${id}/files`, { path: "late.tex", text: "Late" });
    const seen = view.pdfs.length;
    await until(() => view.pdfs.length > seen, "the PDF with the new file");
    a.ws.close();
    await until(() => view.ws.readyState === WebSocket.CLOSED, "the preview to close");
  });

  test("keep their pages while something is wrong, and say what", async () => {
    const id = await create({ "main.tex": "\\documentclass{article}\n\\begin{document}\nHi" });
    const a = await openEditor(s, ada.cookie, id);
    const last = <E extends "diagnostics" | "preview" | "build">(name: E) =>
      a.events.findLast((e): e is Extract<ServerEvent, { event: E }> => e.event === name);
    const { items } = await a.event("diagnostics", (e) =>
      e.items.some((d) => d.severity === "error"),
    );
    expect(items[0]?.path).toBe("main.tex");
    await a.event("preview", (e) => e.state === "broken");
    const { id: fileId, text } = textOf(a.doc, "main.tex");
    text.insert(text.length, " there\n\\end{document}\n");
    await a.event("preview", (e) => e.state === "ready");
    await until(() => last("diagnostics")?.items.length === 0, "no problems");
    text.insert(text.toString().indexOf("Hi"), "\\input{nope}\n");
    await until(() => last("build")?.outdated === true, "outdated pages");
    expect(last("preview")?.state).toBe("ready");
    await until(() => last("diagnostics")?.items.length, "a problem");
    expect(last("diagnostics")?.items).toMatchObject([
      { fileId, severity: "error", from: { line: 2 }, message: expect.stringContaining("nope") },
    ]);
    a.ws.close();
  });

  test("have completions, definitions and a tidy source", async () => {
    const id = await create({
      "main.tex": doc(
        "\\section{One}\\label{sec:one}\nSee \\ref{sec}.\n\\begin{itemize}\n\\item a\n\\end{itemize}",
      ),
    });
    const a = await openEditor(s, ada.cookie, id);
    const { id: fileId, text } = textOf(a.doc, "main.tex");
    const at = text.toString().indexOf("{sec}") + 4;
    const items = await until(async () => {
      const { result } = await a.request("complete", { fileId, pos: cursor(text, at) });
      return (result as CompletionItem[] | null)?.length ? (result as CompletionItem[]) : null;
    }, "completions");
    expect(items.find((c) => c.label === "sec:one")).toMatchObject({
      insert: "sec:one",
      before: 3,
    });
    text.insert(at, ":one");
    const def = await a.request("definition", { fileId, pos: cursor(text, at + 2) });
    expect(def.result).toMatchObject({ fileId, line: 3 });
    const { result } = await a.request("format", { fileId });
    expect((result as { text: string }).text).toContain("\n\\begin{itemize}\n  \\item a\n");
    a.ws.close();
  });

  test("show figures and diagrams that Typst draws, also in an exported archive", async () => {
    const id = await create({
      "main.tex": doc(
        "\\includegraphics{fig/a.pdf}\\includegraphics{b.pdf}",
        "\\usepackage{graphicx}",
      ),
      "fig/a.typ": "#nope",
      "b.dot": "digraph { Eins -> Zwei }",
      // Someone's own file, although the drawing is what LaTeX shows.
      "b.pdf": "mine",
    });
    const a = await openEditor(s, ada.cookie, id);
    const { items } = await a.event("diagnostics", (e) => e.items.length > 0);
    const { id: fileId, text } = textOf(a.doc, "fig/a.typ");
    expect(items).toMatchObject([{ fileId, message: "unknown variable: nope" }]);
    text.delete(0, text.length);
    text.insert(0, "Drawn");
    await until(
      () => a.events.findLast((e) => e.event === "diagnostics")?.items.length === 0,
      "no errors",
    );
    a.ws.close();
    const zip = await ada.api("GET", `/projects/${id}/export?format=zip`);
    const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
    expect(Object.keys(files).sort()).toEqual([
      "b.dot",
      "b.pdf",
      "fig/a.pdf",
      "fig/a.typ",
      "main.tex",
    ]);
    expect(strFromU8(files["fig/a.pdf"] ?? new Uint8Array(), true)).toMatch(/^%PDF/);
    expect(strFromU8(files["b.pdf"] ?? new Uint8Array())).toBe("mine");
  });

  test("start from a template or a blank page, and follow when files move", async () => {
    const { starters, latex } = await ada.json<Library>("GET", "/library");
    expect(latex).toBe(true);
    const ours = starters.filter((x) => x.slug.startsWith("latex-"));
    expect(ours).toHaveLength(3);
    const compiled = await Promise.all(
      [
        ...ours.map((x) => ({ from: "starter", slug: x.slug })),
        { from: "blank", language: "latex" },
      ].map(async (source) => {
        const p = await ada.json<{ id: string }>("POST", "/projects", { name: "50% & #1", source });
        return s.deps.rooms.use(p.id, async (room) => {
          const { main, ...t } = await room.compileTarget();
          const { errors, warnings } = await s.deps.exports.check({ ...t, main: main ?? "" });
          return { main, errors, warnings };
        });
      }),
    );
    for (const c of compiled) expect(c).toEqual({ main: "main.tex", errors: "", warnings: "" });
    expect((await ada.api("GET", "/starters/latex-slides")).headers.get("content-type")).toBe(
      "image/png",
    );

    const id = await create({ "main.tex": doc("\\input{one}"), "one.tex": "Hi", "one.aux": "x" });
    const { references } = await ada.json("POST", `/projects/${id}/move`, {
      from: "one.tex",
      to: "text/one.tex",
    });
    expect(references).toBe(1);
    const zip = await ada.api("GET", `/projects/${id}/export?format=zip`);
    const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
    expect(Object.keys(files).sort()).toEqual(["main.tex", "one.aux", "text/one.tex"]);
    expect(strFromU8(files["main.tex"] ?? new Uint8Array())).toContain("\\input{text/one}");
  });

  test("and Typst ones can take turns", async () => {
    const id = await create({ "main.tex": doc("Hi"), "other/x.typ": "= Hi\n" });
    const a = await openEditor(s, ada.cookie, id);
    const ready = await a.event("preview", (e) => e.state === "ready");
    await ada.json("POST", `/projects/${id}/main`, { path: "other/x.typ" });
    const next = await a.event("preview", (e) => e.state === "ready" && e.key !== ready.key);
    await ada.json("POST", `/projects/${id}/main`, { path: "main.tex" });
    await a.event("preview", (e) => e.state === "ready" && ![ready.key, next.key].includes(e.key));
    a.ws.close();
  });
});

test.skipIf(hasLatex)("without LaTeX, its documents can be edited, but not shown", async () => {
  const id = await create({ "main.tex": "\\documentclass{article}" });
  const a = await openEditor(s, ada.cookie, id);
  expect((await a.event("hello")).latex).toBe(false);
  await a.event("preview", (e) => e.state === "unavailable");
  const { starters, latex } = await ada.json<Library>("GET", "/library");
  expect([latex, starters.some((x) => x.slug.startsWith("latex-"))]).toEqual([false, false]);
  const res = await ada.api("GET", `/projects/${id}/export?format=pdf`);
  expect(res.status).toBe(422);
  a.ws.close();
});

describe("exports", () => {
  test("are named after the document's title", async () => {
    const id = await create({ "main.typ": DOC }, "Projektname");
    const res = await ada.api("GET", `/projects/${id}/export?format=pdf`);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    const name = /filename\*=UTF-8''(\S+)/.exec(res.headers.get("content-disposition") ?? "")?.[1];
    expect(decodeURIComponent(name ?? "")).toBe("Übung 3 - Wärme-Leitung.pdf");
    const zip = await ada.api("GET", `/projects/${id}/export?format=zip`);
    expect(decodeURIComponent(zip.headers.get("content-disposition") ?? "")).toContain(
      "Übung 3 - Wärme-Leitung.zip",
    );
  });
  test("fall back to the project's name, and explain errors", async () => {
    const id = await create({ "main.typ": "Hi #pagebreak() there" }, "Mein Projekt");
    const res = await ada.api("GET", `/projects/${id}/export?format=png`);
    expect(res.headers.get("content-disposition")).toContain('"Mein Projekt.zip"');
    const pages = unzipSync(new Uint8Array(await res.arrayBuffer()));
    expect(Object.keys(pages)).toEqual(["Mein Projekt 1.png", "Mein Projekt 2.png"]);
    const bad = await create({ "main.typ": "#nope" });
    const err = await ada.api("GET", `/projects/${bad}/export?format=pdf`);
    expect(err.status).toBe(422);
    expect(((await err.json()) as { error: string }).error).toContain("main.typ:1");
  });
});

describe("documents", () => {
  test("cannot read outside their project", async () => {
    for (const p of ["../../../../../../../../etc/passwd", "/etc/passwd", "/../../etc/passwd"]) {
      const id = await create({ "main.typ": `#read("${p}")` });
      const res = await ada.api("GET", `/projects/${id}/export?format=pdf`);
      expect(res.status).toBe(422);
      const a = await openEditor(s, ada.cookie, id);
      const { items } = await a.event("diagnostics", (e) => e.items.length > 0);
      expect(items[0]?.message).toMatch(/not found|outside|access denied|escape/);
      a.ws.close();
    }
  });
});

describe("files, folders and templates", () => {
  test("creating, moving and deleting", async () => {
    const id = await create({ "main.typ": "x" });
    const post = (p: string, b: unknown) => ada.api("POST", `/projects/${id}/${p}`, b);
    expect((await post("files", { path: "chapters/one.typ", text: "1" })).status).toBe(200);
    expect((await post("files", { path: "Chapters/ONE.typ", text: "1" })).status).toBe(409);
    expect((await post("files", { path: "../x.typ", text: "1" })).status).toBe(422);
    expect((await post("files", { path: "chapters", text: null })).status).toBe(409);
    expect((await post("move", { from: "chapters", to: "parts" })).status).toBe(200);
    expect((await post("move", { from: "parts", to: "parts/inner" })).status).toBe(409);
    const paths = () => s.deps.rooms.use(id, (r) => r.files().map((f) => f.path));
    expect(await paths()).toEqual(["main.typ", "parts/one.typ"]);
    expect((await post("remove", { path: "parts" })).status).toBe(200);
    expect(await paths()).toEqual(["main.typ"]);
  });
  test("a drawing is not saved over someone else's", async () => {
    const id = await create({ "main.typ": "x" });
    const put = async (svg: string, replaces?: string[]) => {
      const q = new URLSearchParams({
        path: "a.drawio.svg",
        ...(replaces ? { replaces: replaces.map(hashOf).join() } : {}),
      });
      const p = `/projects/${id}/upload?${q}`;
      return (await ada.api("PUT", p, undefined, strToU8(svg))).status;
    };
    expect(await put("<svg>1</svg>")).toBe(200);
    expect(await put("<svg>2</svg>", ["<svg>1</svg>"])).toBe(200);
    expect(await put("<svg>3</svg>", ["<svg>1</svg>"])).toBe(409);
    expect(await put("<svg>3</svg>", [])).toBe(409);
    // Saved before, but the answer got lost.
    expect(await put("<svg>3</svg>", ["<svg>1</svg>", "<svg>2</svg>"])).toBe(200);
  });
  test("moving a file changes the paths that lead to it", async () => {
    const id = await create({
      "main.typ": '#import "tools.typ"\n#include "parts/one.typ"\n#tools.note[See "tools.typ"]\n',
      "tools.typ": "#let note(x) = x\n",
      "parts/one.typ": '#import "../tools.typ": note\n#read("data.csv")\n',
      "parts/data.csv": "1",
    });
    const a = await openEditor(s, ada.cookie, id);
    const move = (from: string, to: string) =>
      ada.json<{ references: number }>("POST", `/projects/${id}/move`, { from, to });
    expect(await move("tools.typ", "lib/helpers.typ")).toEqual({ references: 2 });
    expect(await move("parts", "kapitel")).toEqual({ references: 1 });
    await until(
      () => textOf(a.doc, "main.typ").text.toString().includes("kapitel"),
      "the new paths",
    );
    expect(textOf(a.doc, "main.typ").text.toString()).toBe(
      '#import "lib/helpers.typ" as tools\n#include "kapitel/one.typ"\n#tools.note[See "tools.typ"]\n',
    );
    expect(textOf(a.doc, "kapitel/one.typ").text.toString()).toBe(
      '#import "../lib/helpers.typ": note\n#read("data.csv")\n',
    );
    expect((await ada.api("GET", `/projects/${id}/export?format=pdf`)).status).toBe(200);
    a.ws.close();
  });
  test("every kind of written diagram compiles as it is inserted", async () => {
    const files: Record<string, string> = {};
    let main = "";
    for (const d of DIAGRAM_SOURCES) {
      const path = `diagrams/x.${d.endings[0]}`;
      files[path] = d.example;
      main += `${importOf(d)}\n#${callOf(d, path)}\n`;
      expect(diagramSource(path)).toBe(d);
      expect(importPlace(d, main)).toBeNull();
    }
    const id = await create({ ...files, "main.typ": main });
    const paths = await s.deps.rooms.use(id, (r) => r.files());
    expect(paths.every((f) => f.kind === "text")).toBe(true);
    const res = await ada.api("GET", `/projects/${id}/export?format=pdf`);
    expect(res.status, res.ok ? "" : await res.text()).toBe(200);
  });
  test("downloading a package is not mistaken for an error", async () => {
    const id = await create({ "main.typ": '#import "@preview/bob-draw:0.1.1"\n#nope' });
    const res = await ada.api("GET", `/projects/${id}/export?format=pdf`);
    expect(await res.json()).toEqual({ error: "main.typ:2:1: error: unknown variable: nope" });
  });
  test("a shared template can be used by others, but not changed", async () => {
    const id = await create({ "main.typ": "= Vorlage", "logo.png": "\u0001\u0002" });
    const t = await ada.json<{ id: string }>("POST", "/projects", {
      name: "Unser Protokoll",
      source: { from: "project", id },
      template: { description: "", shared: false },
    });
    const templates = async () => (await bob.json<Library>("GET", "/library")).templates;
    expect(await templates()).toEqual([]);
    await ada.json("PATCH", `/projects/${t.id}`, { shared: true });
    expect((await templates()).map((x) => x.name)).toEqual(["Unser Protokoll"]);
    expect((await bob.api("PATCH", `/projects/${t.id}`, { name: "x" })).status).toBe(403);
    const mine = await bob.json<{ id: string }>("POST", "/projects", {
      name: "Übung 1",
      source: { from: "project", id: t.id },
    });
    const zip = await bob.api("GET", `/projects/${mine.id}/export?format=zip`);
    const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
    expect(Object.keys(files).sort()).toEqual(["logo.png", "main.typ"]);
    expect(strFromU8(files["logo.png"] ?? new Uint8Array())).toBe("\u0001\u0002");
  });
  test("deleting a folder keeps what is inside", async () => {
    const outer = (
      await ada.json<{ id: string }>("POST", "/folders", { name: "Uni", parentId: null })
    ).id;
    const inner = (
      await ada.json<{ id: string }>("POST", "/folders", { name: "WS", parentId: outer })
    ).id;
    const id = await create({ "main.typ": "" });
    await ada.json("PATCH", `/projects/${id}`, { folderId: inner });
    expect((await ada.api("PATCH", `/folders/${outer}`, { parentId: inner })).status).toBe(409);
    expect((await bob.api("DELETE", `/folders/${outer}`)).status).toBe(404);
    await ada.json("DELETE", `/folders/${inner}`);
    const l = await ada.json<Library>("GET", "/library");
    expect(l.projects.find((p) => p.id === id)?.folderId).toBe(outer);
  });
  test("deleting for good needs the trash first", async () => {
    const id = await create({ "main.typ": "" });
    expect((await ada.api("DELETE", `/projects/${id}`)).status).toBe(409);
    await ada.json("PATCH", `/projects/${id}`, { trashed: true });
    expect((await ada.api("DELETE", `/projects/${id}`)).status).toBe(200);
  });
});

describe("versions", () => {
  test("are saved after a pause, only if something changed, and can be restored", async () => {
    const id = await create({ "main.typ": "eins", "a/b.typ": "b" });
    const list = () => ada.json<VersionInfo[]>("GET", `/projects/${id}/versions`);
    await s.deps.versions.sweep();
    expect(await list()).toEqual([]); // Too early.
    const later = () => s.deps.versions.sweep(new Date(Date.now() + 3_600_000));
    await later();
    await later();
    expect(await list()).toHaveLength(1);

    await s.deps.rooms.use(id, async (room) => {
      textOf(room.doc, "main.typ").text.insert(4, " zwei");
      await room.save();
    });
    await ada.json("POST", `/projects/${id}/remove`, { path: "a/b.typ" });
    const first = (await list()).at(-1);
    await ada.json("POST", `/projects/${id}/versions/${first?.id}/restore`);
    await s.deps.rooms.use(id, (room) => {
      expect(room.files().map((f) => f.path)).toEqual(["a/b.typ", "main.typ"]);
      expect(textOf(room.doc, "main.typ").text.toString()).toBe("eins");
    });
    // The first one, what was there before deleting and before restoring, and the restored state.
    const all = await list();
    expect(all.map((v) => v.kind)).toEqual(["restore", "auto", "auto", "auto"]);
    const { manifest } = await ada.json<VersionDetail>(
      "GET",
      `/projects/${id}/versions/${all[2]?.id}`,
    );
    expect(Object.keys(manifest.files)).toEqual(["a/b.typ", "main.typ"]);
    expect(manifest.files["main.typ"]?.size).toBe("eins zwei".length);
    const pdf = await ada.api("GET", `/projects/${id}/export?format=pdf&version=${all[1]?.id}`);
    expect(pdf.status).toBe(200);
    expect((await bob.api("GET", `/projects/${id}/versions/${first?.id}`)).status).toBe(404);
  });
});

describe("versions and people typing at the same time", () => {
  test("edits after the pause are not hidden in an automatic version", async () => {
    const id = await create({ "main.typ": "eins" });
    await s.deps.rooms.use(id, async (room) => {
      // The sweep picks the project, and then someone goes on writing.
      const save = room.save.bind(room);
      vi.spyOn(room, "save").mockImplementationOnce(async () => {
        textOf(room.doc, "main.typ").text.insert(4, " zwei");
        await save();
      });
      await s.db
        .update(project)
        .set({ editedAt: new Date(Date.now() - 3_600_000) })
        .where(eq(project.id, id));
      await s.deps.versions.sweep();
    });
    expect(await ada.json("GET", `/projects/${id}/versions`)).toEqual([]);
  });

  test("restoring keeps what arrived during the backup", async () => {
    const id = await create({ "main.typ": "alt" });
    const v = await ada.json<VersionInfo>("POST", `/projects/${id}/versions`, { name: "Alt" });
    await s.deps.rooms.use(id, async (room) => {
      const save = room.save.bind(room);
      vi.spyOn(room, "save").mockImplementationOnce(async () => {
        await save();
        textOf(room.doc, "main.typ").text.insert(3, " und neu");
      });
      await s.deps.versions.restore(room, v.id, { userId: ada.id, label: "Ada" });
      expect(textOf(room.doc, "main.typ").text.toString()).toBe("alt");
    });
    const all = await ada.json<VersionInfo[]>("GET", `/projects/${id}/versions`);
    const texts = await Promise.all(
      all.map(async ({ id: version }) => {
        const d = await ada.json<VersionDetail>("GET", `/projects/${id}/versions/${version}`);
        const hash = d.manifest.files["main.typ"]?.hash ?? "";
        return strFromU8((await s.deps.versions.contents(id, [hash])).get(hash) ?? strToU8("?"));
      }),
    );
    expect(texts).toContain("alt und neu");
  });
});

describe("agents", () => {
  test("connect with OAuth, edit live, and are cut off when disconnected", async () => {
    const challenge = await fetch(`${s.base}/mcp`, { method: "POST" });
    expect(challenge.status).toBe(401);
    const meta = /resource_metadata="([^"]+)"/.exec(
      challenge.headers.get("www-authenticate") ?? "",
    )?.[1];
    expect(((await (await fetch(meta ?? "")).json()) as { resource: string }).resource).toBe(
      `${s.base}/mcp`,
    );

    const agent = await connectAgent(s, ada.cookie, "projects:read projects:write offline_access");
    const made = await agent.call("create_project", {
      name: "Vom Agenten",
      files: { "main.typ": DOC },
    });
    const id = /[0-9a-f-]{36}/.exec(made.text)?.[0] ?? "";
    const a = await openEditor(s, ada.cookie, id);
    const edited = await agent.call("edit_file", {
      project: id,
      path: "main.typ",
      old_text: "Hallo Welt.",
      new_text: "Hallo Ada.",
    });
    expect(edited).toMatchObject({ error: false });
    await until(() => textOf(a.doc, "main.typ").text.toString().includes("Hallo Ada."), "the edit");
    await agent.call("write_file", { project: id, path: "a.typ", content: '#include "main.typ"' });
    const moved = { project: id, action: "move", path: "main.typ", to: "text/haupt.typ" };
    expect((await agent.call("manage_file", moved)).text).toContain(
      "Changed 1 path in the documents",
    );
    await agent.call("manage_file", { ...moved, path: "text/haupt.typ", to: "main.typ" });
    expect((await agent.call("list_versions", { project: id })).text).toContain(
      "Before changes by Test Agent (for Ada)",
    );
    expect((await agent.call("compile", { project: id })).text).toContain("1 pages");
    expect((await agent.call("render_page", { project: id })).content[0]?.mimeType).toBe(
      "image/png",
    );
    const link = (await agent.call("export_project", { project: id })).text;
    expect((await fetch(link)).headers.get("content-disposition")).toContain(".pdf");
    expect((await fetch(`${link}x`)).status).toBe(403);

    // Someone else's project does not exist for this agent.
    const b = await bob.json<{ id: string }>("POST", "/projects", {
      name: "B",
      source: { from: "blank" },
    });
    expect(await agent.call("read_file", { project: b.id, path: "main.typ" })).toMatchObject({
      error: true,
    });

    await ada.json("DELETE", "/connections", { clientId: agent.clientId });
    const after = await fetch(`${s.base}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${agent.token}` },
    });
    expect(after.status).toBe(401);
    a.ws.close();
  });
  test("upload files and archives through a link", async () => {
    const id = await create({ "main.typ": "alt", "kapitel/a.typ": "a" });
    const agent = await connectAgent(s, ada.cookie, "projects:read projects:write offline_access");
    const put = async (path: string, body: Uint8Array) => {
      const link = await agent.call("upload_file", { project: id, path });
      const r = await fetch(link.text, { method: "PUT", body: new Uint8Array(body) });
      return { status: r.status, text: await r.text(), link: link.text };
    };
    const read = async (path: string) =>
      (await agent.call("read_file", { project: id, path })).text.replace(/^1\t/, "");

    expect(await put("main.typ", strToU8("neu"))).toMatchObject({ status: 200 });
    expect(await read("main.typ")).toBe("neu");
    expect((await agent.call("list_versions", { project: id })).text).toContain("Before changes");

    // The only folder in an archive stays, unlike when a whole project is imported.
    const zip = zipSync({ "assets/x.svg": strToU8("<svg/>"), "assets/y.png": strToU8("png") });
    expect((await put("/", zip)).text).toBe("Saved 2 files.\n");
    await put("kapitel/", zipSync({ "a.typ": strToU8("A"), "b.typ": strToU8("b") }));
    expect(await read("kapitel/a.typ")).toBe("A");
    const files = (await agent.call("list_files", { project: id })).text;
    for (const p of ["assets/x.svg", "assets/y.png", "kapitel/b.typ"]) expect(files).toContain(p);

    const bad = await put("/", zipSync({ "../raus.typ": strToU8("x") }));
    expect(bad.status).toBe(422);
    expect((await put("/", strToU8("no zip"))).status).toBe(422);
    expect((await fetch(`${bad.link}x`, { method: "PUT", body: "x" })).status).toBe(403);
    // A download link is no upload link.
    const download = (await agent.call("export_project", { project: id })).text;
    const swapped = download.replace("/download/", "/upload/");
    expect((await fetch(swapped, { method: "PUT", body: "x" })).status).toBe(403);
    const theirs = await bob.json<{ id: string }>("POST", "/projects", {
      name: "B",
      source: { from: "blank" },
    });
    expect(await agent.call("upload_file", { project: theirs.id, path: "/" })).toMatchObject({
      error: true,
    });

    const reader = await connectAgent(s, ada.cookie, "projects:read offline_access");
    expect((await reader.call("upload_file", { project: id, path: "/" })).error).toBe(true);
  });
  test("sort projects into library folders", async () => {
    const agent = await connectAgent(s, ada.cookie, "projects:read projects:write offline_access");
    const organize = (args: Record<string, unknown>) => agent.call("organize_library", args);
    const where = async (name: string) =>
      (await agent.call("list_projects", { query: name })).text.split(" · in folder ")[1] ?? "";

    const made = await agent.call("create_project", { name: "Sortiert A", folder: "Fach/WS" });
    expect(made.error).toBe(false);
    const b = await create({ "main.typ": "b" }, "Sortiert B");
    // Finds the folder that is there, whatever the case.
    expect((await organize({ action: "move_project", project: b, to: "fach/ws/" })).text).toBe(
      "Moved to Fach/WS.",
    );
    // The folder around it is not empty, either.
    expect((await agent.call("list_projects", {})).text).not.toMatch(/without projects:.*Fach/);
    expect(await where("Sortiert A")).toBe("Fach/WS");
    expect(await where("Sortiert B")).toBe("Fach/WS");
    const l = await ada.json<Library>("GET", "/library");
    expect(l.folders.filter((f) => f.name === "WS" && f.parentId)).toHaveLength(1);

    await organize({ action: "move_folder", folder: "Fach/WS", to: "Archiv/2026" });
    expect(await where("Sortiert B")).toBe("Archiv/2026");
    expect((await agent.call("list_projects", {})).text).toMatch(/without projects: .*Fach/);
    for (const to of ["Archiv/2026/x/y", "Fach"])
      expect((await organize({ action: "move_folder", folder: "Archiv/2026", to })).error).toBe(
        true,
      );

    await organize({ action: "delete_folder", folder: "Archiv/2026" });
    expect(await where("Sortiert B")).toBe("Archiv");
    await organize({ action: "move_project", project: b, to: "/" });
    expect(await where("Sortiert B")).toBe("");
    expect((await organize({ action: "delete_folder", folder: "Gibt es nicht" })).error).toBe(true);

    // Folders of others stay out of reach.
    const other = await connectAgent(s, bob.cookie, "projects:read projects:write offline_access");
    expect((await other.call("list_projects", {})).text).not.toContain("Archiv");
    const theirs = await other.call("organize_library", {
      action: "delete_folder",
      folder: "Fach",
    });
    expect(theirs.error).toBe(true);
  });
  test("cannot write with read access only", async () => {
    const id = await create({ "main.typ": "x" });
    const agent = await connectAgent(s, ada.cookie, "projects:read offline_access");
    expect((await agent.call("read_file", { project: id, path: "main.typ" })).text).toBe("1\tx");
    const r = await agent.call("write_file", { project: id, path: "main.typ", content: "y" });
    expect(r.error).toBe(true);
    expect(r.text).toContain("projects:write");
  });
});

test("a single diff never splits an emoji", () => {
  expect(singleDiff("a😀b", "a😁b")).toEqual({ from: 1, remove: 2, insert: "😁" });
  expect(singleDiff("aaa", "aa")).toEqual({ from: 2, remove: 1, insert: "" });
  expect(singleDiff("x", "x")).toBeNull();
});
