import mysql from "mysql2/promise";
import { createLogger } from "../utils/logger.js";

const logger = createLogger("DbClient");

let pool = null;

/**
 * Returns a singleton mysql2 connection pool. Pass config on first call to initialise.
 * Subsequent calls ignore the argument and return the cached pool.
 */
export function getDbPool(dbConfig) {
  if (pool) return pool;

  const { host, port, name, user, password } = dbConfig;

  pool = mysql.createPool({
    host,
    port,
    database: name,
    user,
    password,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    enableKeepAlive: true,
  });

  logger.info(`MySQL pool created (${host}:${port}/${name})`);
  return pool;
}
