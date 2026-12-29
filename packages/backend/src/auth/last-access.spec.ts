import { AuthService } from "./auth.service";

/** "Último acceso" in the console: sign-ups and open sessions count too (round 5, 7). */
const service = (update: jest.Mock) =>
  new AuthService({ user: { update } } as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any) as any;

describe("last access", () => {
  it("is written the first time and then once an hour at most", async () => {
    const update = jest.fn(async () => ({}));
    const auth = service(update);
    await auth.touchLastAccess("u1", null);
    await auth.touchLastAccess("u1", new Date(Date.now() - 5 * 60 * 1000));
    expect(update).toHaveBeenCalledTimes(1);
    await auth.touchLastAccess("u1", new Date(Date.now() - 2 * 60 * 60 * 1000));
    expect(update).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenLastCalledWith({ where: { id: "u1" }, data: { lastLoginAt: expect.any(Date) } });
  });

  it("never stands in the way of the session", async () => {
    const auth = service(jest.fn(async () => Promise.reject(new Error("database busy"))));
    await expect(auth.touchLastAccess("u1", null)).resolves.toBeUndefined();
  });
});
