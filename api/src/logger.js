// Plain-text log lines in the same format as the Python worker: "2026-12-06 15:10:02,123 INFO message".
// LOG_LEVEL (debug, info, warn, error, silent) sets how much is written; the tests run with silent.

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

/** "2026-12-06 15:10:02,123 INFO message", in local time like Python's asctime. */
export function formatLine(level, message, at = new Date()) {
  const two = (n) => String(n).padStart(2, "0");
  const date = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  const time = `${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}`;
  const ms = String(at.getMilliseconds()).padStart(3, "0");
  return `${date} ${time},${ms} ${level} ${message}`;
}

/**
 * A logger with info, warn and error. Info goes to stdout; warnings and errors to stderr.
 * error(message, err) also writes err's stack trace.
 */
export function createLogger(level = process.env.LOG_LEVEL ?? "info", { out = console.log, err = console.error } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;
  const at = (min) => threshold <= LEVELS[min];

  return {
    info(message) {
      if (at("info")) out(formatLine("INFO", message));
    },
    warn(message) {
      if (at("warn")) err(formatLine("WARNING", message));
    },
    error(message, error) {
      if (at("error")) err(formatLine("ERROR", message) + (error?.stack ? `\n${error.stack}` : ""));
    },
  };
}
