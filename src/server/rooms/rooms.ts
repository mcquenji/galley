import { eq } from "drizzle-orm";
import { project } from "../db/schema/index.js";
import { notFound } from "../errors.js";
import { Room, type RoomDeps } from "./room.js";

const CLOSE_AFTER_MS = 60_000;

/** Every open project. A room stays open while someone holds it, and a minute longer. */
export class Rooms {
  private readonly rooms = new Map<
    string,
    { room: Promise<Room>; holds: number; timer?: NodeJS.Timeout | undefined }
  >();
  private readonly closing = new Map<string, Promise<void>>();

  constructor(private readonly deps: RoomDeps) {}

  /** Opens the project and keeps it open until `release` is called. */
  async hold(id: string): Promise<{ room: Room; release: () => void }> {
    await this.closing.get(id);
    let entry = this.rooms.get(id);
    if (!entry) {
      entry = { room: this.open(id), holds: 0 };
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
      if (--held.holds === 0)
        held.timer = setTimeout(() => void this.close(id), CLOSE_AFTER_MS).unref();
    };
    try {
      return { room: await held.room, release };
    } catch (e) {
      release();
      throw e;
    }
  }

  async use<T>(id: string, fn: (room: Room) => Promise<T> | T): Promise<T> {
    const { room, release } = await this.hold(id);
    try {
      return await fn(room);
    } finally {
      release();
    }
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

  private async close(id: string) {
    const entry = this.rooms.get(id);
    if (!entry || entry.holds > 0) return;
    this.rooms.delete(id);
    const done = entry.room
      .then((r) => r.close())
      .catch((err) => this.deps.log.error({ err, project: id }, "closing a project failed"))
      .finally(() => this.closing.delete(id));
    this.closing.set(id, done);
    await done;
  }

  /** Saves everything and stops all language servers. */
  async shutdown() {
    const rooms = await this.all();
    await Promise.all(
      rooms.map(async (r) => {
        for (const c of r.connections.values()) c.ws.close(1012, "restarting");
        r.stopLanguageServer();
        await r.save();
        await r.workdir.remove();
      }),
    );
  }
}
