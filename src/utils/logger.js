const LOG_LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };

class Logger {
  #level;
  #context;

  constructor(context = "App", level = "info") {
    this.#context = context;
    this.#level = LOG_LEVELS[level] ?? LOG_LEVELS.info;
  }

  #shouldLog(level) {
    return LOG_LEVELS[level] <= this.#level;
  }

  #format(level, message, meta) {
    const timestamp = new Date().toISOString();
    const prefix = `[${timestamp}] [${level.toUpperCase()}] [${this.#context}]`;
    return meta
      ? `${prefix} ${message} ${JSON.stringify(meta)}`
      : `${prefix} ${message}`;
  }

  error(message, meta) {
    if (this.#shouldLog("error")) console.error(this.#format("error", message, meta));
  }

  warn(message, meta) {
    if (this.#shouldLog("warn")) console.warn(this.#format("warn", message, meta));
  }

  info(message, meta) {
    if (this.#shouldLog("info")) console.log(this.#format("info", message, meta));
  }

  debug(message, meta) {
    if (this.#shouldLog("debug")) console.log(this.#format("debug", message, meta));
  }

  child(context) {
    return new Logger(`${this.#context}:${context}`, Object.keys(LOG_LEVELS).find(
      (k) => LOG_LEVELS[k] === this.#level
    ));
  }
}

export function createLogger(context, level) {
  return new Logger(context, level);
}
