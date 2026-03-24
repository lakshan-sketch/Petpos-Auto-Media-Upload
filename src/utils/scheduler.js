import { createLogger } from "./logger.js";

const logger = createLogger("Scheduler");

export class Scheduler {
  #jobs = new Map();

  register(name, fn, intervalMs) {
    if (this.#jobs.has(name)) {
      throw new Error(`Job "${name}" is already registered.`);
    }

    this.#jobs.set(name, { fn, intervalMs, timerId: null, running: false });
    logger.info(`Registered job: "${name}" (every ${intervalMs / 1000}s)`);
  }

  start(name) {
    const job = this.#jobs.get(name);
    if (!job) throw new Error(`Job "${name}" not found.`);
    if (job.timerId) {
      logger.warn(`Job "${name}" is already scheduled.`);
      return;
    }

    logger.info(`Starting scheduled job: "${name}"`);
    this.#runJob(name, job);
    job.timerId = setInterval(() => this.#runJob(name, job), job.intervalMs);
  }

  stop(name) {
    const job = this.#jobs.get(name);
    if (!job) return;

    if (job.timerId) {
      clearInterval(job.timerId);
      job.timerId = null;
      logger.info(`Stopped scheduled job: "${name}"`);
    }
  }

  stopAll() {
    for (const name of this.#jobs.keys()) {
      this.stop(name);
    }
  }

  async #runJob(name, job) {
    if (job.running) {
      logger.warn(`Skipping "${name}" — previous run still in progress.`);
      return;
    }

    job.running = true;
    try {
      await job.fn();
    } catch (err) {
      logger.error(`Job "${name}" failed.`, { error: err.message });
    } finally {
      job.running = false;
    }
  }

  getStatus() {
    const statuses = {};
    for (const [name, job] of this.#jobs) {
      statuses[name] = {
        scheduled: !!job.timerId,
        running: job.running,
        intervalMs: job.intervalMs,
      };
    }
    return statuses;
  }
}
