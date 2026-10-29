// Test helper: counts what a Dexie database reads and writes, below Dexie (DBCore), per table.
// Call before the database is first used. Writes are measured as the JSON length of each row
// (a close proxy for the structured clone IndexedDB stores).
import type { DBCoreTable } from 'dexie';
import type { OffleadDB } from './schema';

export interface TableMeter {
  /** Rows written (put/add) and their bytes. */
  rowsWritten: number;
  bytesWritten: number;
  /** Values read back (get, getMany, value queries), and cursors opened (scans). */
  valuesRead: number;
  cursors: number;
}

export interface DbMeter {
  table(name: string): TableMeter;
  /** Bytes written to every table so far. */
  bytesWritten(): number;
  reset(): void;
}

const zero = (): TableMeter => ({ rowsWritten: 0, bytesWritten: 0, valuesRead: 0, cursors: 0 });

export function meterDb(db: OffleadDB): DbMeter {
  const meters = new Map<string, TableMeter>();
  const table = (name: string): TableMeter => {
    let m = meters.get(name);
    if (!m) meters.set(name, (m = zero()));
    return m;
  };
  db.use({
    stack: 'dbcore',
    name: 'test-meter',
    create: (down) => ({
      ...down,
      table: (name): DBCoreTable => {
        const inner = down.table(name);
        const m = table(name);
        return {
          ...inner,
          mutate: (req) => {
            if (req.type === 'add' || req.type === 'put') {
              m.rowsWritten += req.values.length;
              for (const value of req.values) m.bytesWritten += JSON.stringify(value).length;
            }
            return inner.mutate(req);
          },
          get: async (req) => {
            const value: unknown = await inner.get(req);
            if (value !== undefined) m.valuesRead += 1;
            return value;
          },
          getMany: async (req) => {
            const values = await inner.getMany(req);
            m.valuesRead += values.filter((v) => v !== undefined).length;
            return values;
          },
          query: async (req) => {
            const result = await inner.query(req);
            if (req.values) m.valuesRead += result.result.length;
            return result;
          },
          openCursor: (req) => {
            m.cursors += 1;
            return inner.openCursor(req);
          },
        };
      },
    }),
  });
  return {
    table,
    bytesWritten: () => [...meters.values()].reduce((sum, m) => sum + m.bytesWritten, 0),
    reset: () => {
      for (const m of meters.values()) Object.assign(m, zero());
    },
  };
}
