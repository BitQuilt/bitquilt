/**
 * The payer's own database (docs/PAYER.md, The books): SQLite through Node's own module, as the tracker's store is.
 * It keeps what the record does not and must not: each fund with its payment and its offer; each person, with the
 * connected account and the roots bound to it, which never leave the payer; the codes a statement signs and the
 * links a person onboards through, each kept as its hash; each payout with the lines it owes the record; the events
 * Stripe sent; and the books, double entry, one row for each movement under its own key, so a movement told twice is
 * kept once. Times are ISO 8601 as the payer's clock writes them.
 */
import { DatabaseSync } from 'node:sqlite';

/** A fund: money a poster pays for a problem, and the offer it becomes (docs/PAYER.md, Money in). */
export interface Fund {
  id: string;
  problem: string;
  per_square: number;
  bar: number;
  budget: number;
  until: string;
  /** The payer's fee on top of the budget. */
  fee: number;
  /** The Checkout Session it is paid through. */
  session: string | null;
  /** open until Stripe says it is paid, failed or expired. */
  state: 'open' | 'paid' | 'failed' | 'expired';
  payment: string | null;
  /** The poster's email as Checkout took it, for the check on people. */
  email: string | null;
  /** The offer, signed, as JSON, once the fund is paid. */
  offer: string | null;
  offer_id: string | null;
  /** When the tracker took the offer. */
  offered: string | null;
  /** Why the tracker refused the offer, where it did. */
  refused: string | null;
  /** The refund sent back at the offer's end, or `none` where nothing was left. */
  refund: string | null;
  made: string;
  paid_at: string | null;
}

/** A person: one connected account, and every root bound to it (docs/PAYER.md, People). */
export interface Person {
  id: string;
  email: string;
  account: string;
  /** When the payer first read the account able to take a transfer. */
  active_since: string | null;
  /** Whether the payer's operator is reading this person's work, which holds their pay. */
  review: number;
  first_paid: string | null;
  made: string;
}

/** A payout: one transfer to one person, and the lines it owes the record once sent (docs/PAYER.md, Money out). */
export interface Payout {
  id: string;
  person: string;
  account: string;
  amount: number;
  /** The signed lines, as JSON: a held line where one changes, then each root's paid line. */
  lines: string;
  transfer: string | null;
  /** How many of the lines the tracker has taken. */
  posted: number;
  made: string;
}

/** The accounts of the books (docs/PAYER.md, The books). */
export type BookAccount = 'stripe' | 'escrow' | 'fees' | 'stripe_fees';

export class PayerStore {
  readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      pragma journal_mode = wal;
      create table if not exists funds (
        id text primary key, problem text not null, per_square integer not null, bar integer not null,
        budget integer not null, until text not null, fee integer not null, session text, state text not null,
        payment text, email text, offer text, offer_id text, offered text, refused text, refund text,
        made text not null, paid_at text
      );
      create index if not exists funds_session on funds (session);
      create table if not exists people (
        id text primary key, email text not null, account text not null, active_since text,
        review integer not null default 0, first_paid text, made text not null
      );
      create table if not exists roots (root text primary key, person text not null, bound text not null);
      create table if not exists codes (hash text primary key, until text not null);
      create table if not exists tokens (hash text primary key, person text not null, until text not null);
      create table if not exists payouts (
        id text primary key, person text not null, account text not null, amount integer not null,
        lines text not null, transfer text, posted integer not null default 0, made text not null
      );
      create table if not exists stripe_events (id text primary key, type text not null, at text not null);
      create table if not exists entries (
        key text primary key, at text not null, debit text not null, credit text not null, amount integer not null
      );
    `);
  }

  /** Runs `work` as one transaction. */
  private atomically<T>(work: () => T): T {
    this.db.exec('begin');
    try {
      const out = work();
      this.db.exec('commit');
      return out;
    } catch (e) {
      this.db.exec('rollback');
      throw e;
    }
  }

  addFund(f: Pick<Fund, 'id' | 'problem' | 'per_square' | 'bar' | 'budget' | 'until' | 'fee' | 'made'>): void {
    this.db
      .prepare(
        `insert into funds (id, problem, per_square, bar, budget, until, fee, state, made)
         values (?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
      )
      .run(f.id, f.problem, f.per_square, f.bar, f.budget, f.until, f.fee, f.made);
  }

  fund(id: string): Fund | null {
    return (this.db.prepare('select * from funds where id = ?').get(id) as Fund | undefined) ?? null;
  }

  fundOfSession(session: string): Fund | null {
    return (this.db.prepare('select * from funds where session = ?').get(session) as Fund | undefined) ?? null;
  }

  funds(): Fund[] {
    return this.db.prepare('select * from funds order by made, id').all() as unknown as Fund[];
  }

  /** Sets a fund's fields that change after it is asked for. */
  setFund(id: string, fields: Partial<Omit<Fund, 'id' | 'problem' | 'per_square' | 'bar' | 'budget'>>): void {
    const names = Object.keys(fields);
    if (!names.length) return;
    const values = names.map((n) => (fields as Record<string, string | number | null>)[n] ?? null);
    this.db.prepare(`update funds set ${names.map((n) => `${n} = ?`).join(', ')} where id = ?`).run(...values, id);
  }

  person(id: string): Person | null {
    return (this.db.prepare('select * from people where id = ?').get(id) as Person | undefined) ?? null;
  }

  /** The person a root is bound to, or null. */
  personOf(root: string): Person | null {
    const row = this.db.prepare('select person from roots where root = ?').get(root.toLowerCase()) as
      | { person: string }
      | undefined;
    return row ? this.person(row.person) : null;
  }

  rootsOf(person: string): string[] {
    const rows = this.db.prepare('select root from roots where person = ? order by rowid').all(person) as {
      root: string;
    }[];
    return rows.map((r) => r.root);
  }

  setPerson(id: string, fields: Partial<Pick<Person, 'active_since' | 'review' | 'first_paid'>>): void {
    const names = Object.keys(fields);
    if (!names.length) return;
    const values = names.map((n) => (fields as Record<string, string | number | null>)[n] ?? null);
    this.db.prepare(`update people set ${names.map((n) => `${n} = ?`).join(', ')} where id = ?`).run(...values, id);
  }

  /**
   * A root bound, with the code its statement signed taken, as one write: to a person made here where `made` is
   * given, else to the person already kept.
   */
  bind(root: string, person: string, code: string, at: string, made?: Pick<Person, 'email' | 'account'>): void {
    this.atomically(() => {
      if (made)
        this.db
          .prepare('insert into people (id, email, account, made) values (?, ?, ?, ?)')
          .run(person, made.email, made.account, at);
      this.db
        .prepare('insert into roots (root, person, bound) values (?, ?, ?) on conflict (root) do nothing')
        .run(root.toLowerCase(), person, at);
      this.db.prepare('delete from codes where hash = ?').run(code);
    });
  }

  /** How many people were made after a time: the day's count, which the payer's limit on new people reads. */
  peopleSince(time: string): number {
    const row = this.db.prepare('select count(*) as n from people where made > ?').get(time) as { n: number };
    return row.n;
  }

  addCode(hash: string, until: string): void {
    this.db.prepare('insert into codes (hash, until) values (?, ?)').run(hash, until);
  }

  /** Whether a code is kept and not past its time; the ones past it are dropped. */
  codeGood(hash: string, now: string): boolean {
    this.db.prepare('delete from codes where until <= ?').run(now);
    return Boolean(this.db.prepare('select 1 from codes where hash = ?').get(hash));
  }

  /** Takes a code that bound nothing, so it signs nothing again. */
  dropCode(hash: string): void {
    this.db.prepare('delete from codes where hash = ?').run(hash);
  }

  addToken(hash: string, person: string, until: string): void {
    this.db.prepare('insert into tokens (hash, person, until) values (?, ?, ?)').run(hash, person, until);
  }

  /** The person a link's token is for, while it is good; the tokens past their time are dropped. */
  tokenPerson(hash: string, now: string): string | null {
    this.db.prepare('delete from tokens where until <= ?').run(now);
    const row = this.db.prepare('select person from tokens where hash = ?').get(hash) as { person: string } | undefined;
    return row?.person ?? null;
  }

  addPayout(p: Pick<Payout, 'id' | 'person' | 'account' | 'amount' | 'lines' | 'made'>): void {
    this.db
      .prepare('insert into payouts (id, person, account, amount, lines, made) values (?, ?, ?, ?, ?, ?)')
      .run(p.id, p.person, p.account, p.amount, p.lines, p.made);
  }

  /** The payouts whose transfer or lines are not all done, oldest first. */
  openPayouts(): Payout[] {
    const all = this.db.prepare('select * from payouts order by made, id').all() as unknown as Payout[];
    return all.filter((p) => p.transfer === null || p.posted < (JSON.parse(p.lines) as unknown[]).length);
  }

  setPayout(id: string, fields: Partial<Pick<Payout, 'transfer' | 'posted'>>): void {
    const names = Object.keys(fields);
    if (!names.length) return;
    const values = names.map((n) => (fields as Record<string, string | number | null>)[n] ?? null);
    this.db.prepare(`update payouts set ${names.map((n) => `${n} = ?`).join(', ')} where id = ?`).run(...values, id);
  }

  /** Whether an event Stripe sent was taken before. */
  seen(id: string): boolean {
    return Boolean(this.db.prepare('select 1 from stripe_events where id = ?').get(id));
  }

  see(id: string, type: string, at: string): void {
    this.db
      .prepare('insert into stripe_events (id, type, at) values (?, ?, ?) on conflict do nothing')
      .run(id, type, at);
  }

  /** A movement in the books: `amount` from `credit` to `debit`, kept once under its key. */
  enter(key: string, at: string, debit: BookAccount, credit: BookAccount, amount: number): void {
    if (amount <= 0) return;
    this.db
      .prepare('insert into entries (key, at, debit, credit, amount) values (?, ?, ?, ?, ?) on conflict do nothing')
      .run(key, at, debit, credit, amount);
  }

  hasEntry(key: string): boolean {
    return Boolean(this.db.prepare('select 1 from entries where key = ?').get(key));
  }

  /** Each account's debits less its credits; a liability, such as what is held for problems, is below zero. */
  balances(): Record<BookAccount, number> {
    const out: Record<BookAccount, number> = { stripe: 0, escrow: 0, fees: 0, stripe_fees: 0 };
    const rows = this.db.prepare('select debit, credit, amount from entries').all() as {
      debit: BookAccount;
      credit: BookAccount;
      amount: number;
    }[];
    for (const r of rows) {
      out[r.debit] += r.amount;
      out[r.credit] -= r.amount;
    }
    return out;
  }
}
