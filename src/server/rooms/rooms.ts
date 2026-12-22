import { eq } from "drizzle-orm";
import { project } from "../db/schema/index.js";
import { notFound, UserError } from "../errors.js";
import { Room, type RoomDeps } from "./room.js";

const CLOSE_AFTER_MS = 60_000;
const RETRY_CLOSE_MS = 10_000;
/** How long a stopping server waits for requests that are being answered. */
const DRAIN_MS = 3_000;

interface Entry {
  room: Promise<Room>;
  holds: number;
  timer?: NodeJS.Timeout | undefined;
  closing: boolean;
}

/** Every open project. A room stays open while someone holds it, and a minute longer. */
export class Rooms {
  private readonly rooms = new Map<string, Entry>();
  private readonly working = new Set<Promise<unknown>>();
  private stopping = false;

  constructor(private readonly deps: RoomDeps) {}

  /** Opens the project and keeps it open until `release` is called. */
  async hold(id: string): Promise<{ room: Room; release: () => void }> {
    if (this.stopping) throw new UserError(503, "Galley is restarting. Try again in a moment.");
    let entry = this.rooms.get(id);
    if (!entry) {
      entry = { room: this.open(id), holds: 0, closing: false };
      this.rooms.set(id, entry);
      const opened = entry;
      entry.room.catch(() => {
        if (this.rooms.get(id) === opened) this.rooms.delete(id);
      });
    }
    const held = entry;
    held.holds++;
    clearTimeout(held.timer);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      if (--held.holds === 0) this.closeLater(id, held, CLOSE_AFTER_MS);
    };
    try {
      return { room: await held.room, release };
    } catch (e) {
      release();
      throw e;
    }
  }

  use<T>(id: string, fn: (room: Room) => Promise<T> | T): Promise<T> {
    const run = this.hold(id).then(async ({ room, release }) => {
      try {
        return await fn(room);
      } finally {
        release();
      }
    });
    this.working.add(run);
    const done = () => this.working.delete(run);
    run.then(done, done);
    return run;
  }

  /** The room if it is open right now. */
  async peek(id: string) {
    return this.rooms.get(id)?.room.catch(() => null) ?? null;
  }

  async all() {
    return (await Promise.all([...this.rooms.keys()].map((id) => this.peek(id)))).filter(
      (r) => r !== null,
    );
  }

  private async open(id: string) {
    const [row] = await this.deps.db
      .select({ name: project.name, state: project.state })
      .from(project)
      .where(eq(project.id, id));
    if (!row) throw notFound();
    const room = new Room(id, row.name, this.deps);
    room.load(row.state);
    return room;
  }

  private closeLater(id: string, entry: Entry, ms: number) {
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => void this.close(id, entry), ms).unref();
  }

  /**
   * The room stays the one everybody gets until all of it is stored. If that
   * fails, or someone comes back meanwhile, it goes on living.
   */
  private async close(id: string, entry: Entry) {
    if (this.stopping || entry.closing || entry.holds > 0 || this.rooms.get(id) !== entry) return;
    entry.closing = true;
    try {
      const room = await entry.room;
      await room.settle();
      if (this.stopping || entry.holds > 0 || room.unsaved) return;
      this.rooms.delete(id);
      await room
        .dispose()
        .catch((err) => this.deps.log.warn({ err, project: id }, "cleaning up a project failed"));
    } catch (err) {
      this.deps.log.error({ err, project: id }, "closing a project failed, trying again");
    } finally {
      entry.closing = false;
      if (!entry.holds && this.rooms.get(id) === entry) this.closeLater(id, entry, RETRY_CLOSE_MS);
    }
  }

  /** Lets running requests finish, then saves everything and stops all language servers. */
  async shutdown() {
    this.stopping = true;
    const rooms = await this.all();
    for (const r of rooms) for (const c of r.connections.values()) c.ws.close(1012, "restarting");
    await Promise.race([
      Promise.allSettled([...this.working]),
      new Promise((r) => setTimeout(r, DRAIN_MS)),
    ]);
    const results = await Promise.allSettled(
      rooms.map(async (r) => {
        r.freeze();
        // Twice: a save that was under way may not have had the last changes.
        await r.save().catch(() => r.save());
        await r.dispose();
      }),
    );
    for (const [i, r] of results.entries())
      if (r.status === "rejected")
        this.deps.log.error({ err: r.reason, project: rooms[i]?.id }, "the last save failed");
  }
}
