import { collectGarbage, scrub } from "./store/files.js";
import { lastBackupAge, runBackup } from "./store/backup.js";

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
  // backup once a day: checked every 30 minutes, and soon after start if the last one is old
  const backupIfDue = () => (lastBackupAge() > 20 * 60 * 60 * 1000 ? runBackup() : "not due");
  every(30 * 60 * 1000, "backup", backupIfDue);
  setTimeout(() => {
    try {
      backupIfDue();
    } catch (e) {
      console.error("[job] backup failed", e);
    }
  }, 2 * 60 * 1000).unref();
}
