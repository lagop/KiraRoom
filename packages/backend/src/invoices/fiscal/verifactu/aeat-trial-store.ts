import { randomUUID } from "crypto";

type Row = Record<string, any>;

/**
 * The few Prisma calls VerifactuRecordsService and VerifactuDispatcher make,
 * over arrays in memory. The trial against the AEAT (aeat-trial.ts) runs the
 * real services on it, so what it sends is what the application sends, with
 * no database and nothing stored when it ends.
 */
class Table {
  readonly rows: Row[] = [];

  constructor(private readonly defaults: () => Row = () => ({})) {}

  private matches(row: Row, where: Row = {}): boolean {
    return Object.entries(where).every(([key, cond]) => {
      const value = row[key];
      if (cond === null || typeof cond !== "object" || cond instanceof Date) return value === cond;
      if ("in" in cond) return cond.in.includes(value);
      if ("lte" in cond) return value <= cond.lte;
      if ("gt" in cond) return value > cond.gt;
      throw new Error(`Condition not supported by the trial store: ${key} ${JSON.stringify(cond)}`);
    });
  }

  private apply(row: Row, data: Row): Row {
    for (const [key, value] of Object.entries(data)) {
      row[key] = value && typeof value === "object" && "increment" in value ? row[key] + value.increment : value;
    }
    return row;
  }

  create = async ({ data }: { data: Row }) => {
    const row = { id: randomUUID(), createdAt: new Date(), ...this.defaults(), ...data };
    this.rows.push(row);
    return { ...row };
  };
  findMany = async ({ where, orderBy, take }: { where?: Row; orderBy?: Row; take?: number } = {}) => {
    const found = this.rows.filter((r) => this.matches(r, where));
    const [key, direction] = Object.entries(orderBy ?? {})[0] ?? [];
    if (key) found.sort((a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0) * (direction === "desc" ? -1 : 1));
    return found.slice(0, take).map((r) => ({ ...r }));
  };
  findFirst = async (args: Row = {}) => (await this.findMany({ ...args, take: 1 }))[0] ?? null;
  findUnique = this.findFirst;
  findUniqueOrThrow = async (args: Row) => {
    const row = await this.findFirst(args);
    if (!row) throw new Error("Not found in the trial store");
    return row;
  };
  count = async (args: Row = {}) => (await this.findMany(args)).length;
  updateMany = async ({ where, data }: { where: Row; data: Row }) => {
    const found = this.rows.filter((r) => this.matches(r, where));
    found.forEach((r) => this.apply(r, data));
    return { count: found.length };
  };
  update = async (args: { where: Row; data: Row }) => {
    const { count } = await this.updateMany(args);
    if (count !== 1) throw new Error(`Expected one row in the trial store, found ${count}`);
    return this.findFirst({ where: args.where });
  };
}

export class TrialStore {
  readonly tenant = new Table();
  readonly invoice = new Table();
  readonly fiscalCertificate = new Table();
  readonly verifactuSubmission = new Table();
  readonly verifactuChain = new Table(() => ({
    lastSequence: 0,
    lastHash: null,
    lastNif: null,
    lastNumSerie: null,
    lastFecha: null,
    lastGeneratedAt: null,
    nextSendAt: new Date(),
    waitSeconds: 60,
    incidentSince: null,
    failedAttempts: 0,
    lastError: null,
  }));
  readonly verifactuRecord = new Table(() => ({ status: "pending", attempts: 0, errorCode: null, errorDescription: null, csv: null }));

  /** The salon's advisory lock: one process, one salon, nothing to wait for. */
  $executeRaw = async () => 0;
  $transaction = async <T>(work: (tx: this) => Promise<T>): Promise<T> => work(this);
}
