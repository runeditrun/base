/** The company's first content setup wrote to src/first-run.json ("content"). */
export type FirstRunContent = Record<string, unknown>;
type FirstRunRow = {
  table: string;
  values: Readonly<Partial<Record<string, string | number | null>>>;
};
export interface FirstRunStarter {
  /** Ordered inserts into native tables. The database must have no product rows. */
  rows: readonly FirstRunRow[];
  /** Additional bootstrap tables that must be empty. */
  whenEmpty?: readonly string[];
  /** Migration-created rows. One entry permits an empty table or the untouched singleton. Repeated entries require the entire set, matched one-to-one using the same declared and generated columns. Other columns must hold their literal defaults. */
  bootstrap?: readonly (FirstRunRow & {
    /** Columns the migration fills with a generated value, such as a random origin, that the owner never edits. */
    generated?: readonly string[] | undefined;
  })[];
}
export type FirstRunOptions<Env> = { binding?: string } & ({
  /** Initializes an empty installation once, with or without setup answers. */
  starter: FirstRunStarter;
  content?: never;
  apply?: never;
} | {
  /** src/first-run.json's "content"; nothing happens while it is absent. */
  content: FirstRunContent | undefined;
  /** Writes the seed's first content as the installer: idempotent, and never over what the owner changed. */
  apply: (env: Env, content: FirstRunContent) => Promise<void>;
  starter?: never;
});
/** Applies the company's first content once per database before the Worker serves. */
export function withFirstRun<Env, Handler extends { fetch?: (request: never, env: Env, execution: never) => unknown }>(worker: Handler, options: FirstRunOptions<Env>): Handler;
