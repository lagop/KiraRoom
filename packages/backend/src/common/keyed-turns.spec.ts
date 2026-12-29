import { KeyedTurns } from "./keyed-turns";

const tick = () => new Promise((r) => setTimeout(r, 1));

describe("KeyedTurns", () => {
  it("runs the work of one key one at a time, in the order asked for", async () => {
    const turns = new KeyedTurns();
    const seen: string[] = [];
    let running = 0;
    let most = 0;
    await Promise.all(
      ["a", "b", "c", "d"].map((name) =>
        turns.run("salon:day", async () => {
          most = Math.max(most, ++running);
          await tick();
          seen.push(name);
          running--;
        }),
      ),
    );
    expect(most).toBe(1);
    expect(seen).toEqual(["a", "b", "c", "d"]);
  });

  it("does not make another key wait", async () => {
    const turns = new KeyedTurns();
    let release!: () => void;
    const slow = turns.run("one", () => new Promise<void>((r) => (release = r)));
    await expect(turns.run("two", async () => "done")).resolves.toBe("done");
    release();
    await slow;
  });

  it("gives a failure to its own caller only, and lets the next one run", async () => {
    const turns = new KeyedTurns();
    const first = turns.run("k", async () => {
      throw new Error("taken");
    });
    const second = turns.run("k", async () => "ok");
    await expect(first).rejects.toThrow("taken");
    await expect(second).resolves.toBe("ok");
  });

  it("keeps nothing once nobody is waiting", async () => {
    const turns = new KeyedTurns();
    await Promise.all([turns.run("k", tick), turns.run("k", tick), turns.run("j", tick)]);
    await tick();
    expect(turns.size).toBe(0);
  });
});
