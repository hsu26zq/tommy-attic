import { collectGarbage, scrub } from "./store/files.js";

// Background work: remove unused chunks hourly, check stored chunks for damage every 6 hours.
export function startJobs() {
  const every = (ms: number, name: string, fn: () => unknown) =>
    setInterval(() => {
      try {
        const out = fn();
        if (process.env.TA_LOG_JOBS) console.log(`[job] ${name}`, out);
      } catch (e) {
        console.error(`[job] ${name} failed`, e);
      }
    }, ms).unref();
  every(60 * 60 * 1000, "garbage", collectGarbage);
  every(6 * 60 * 60 * 1000, "scrub", () => scrub(500));
}
