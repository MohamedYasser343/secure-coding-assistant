import { Pool } from "pg";

const pool = new Pool();

export const run = (sql: string, values: unknown[]) => pool.query(sql, values);
