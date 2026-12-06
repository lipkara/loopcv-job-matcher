/** An error the API answers with `status` and `{ error: message, ...extra }`. */
export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/**
 * The last middleware: logs every failed request and turns the error into a JSON response.
 * A refused request (4xx) is a warning; anything unexpected (500) is an error, logged with its stack.
 * Express recognises an error handler by its four arguments, so `next` stays although it's unused.
 */
export function createErrorHandler(logger) {
  // eslint-disable-next-line no-unused-vars
  return (err, req, res, next) => {
    const failed = `${req.method} ${req.originalUrl} failed`;
    if (err instanceof HttpError) {
      logger.warn(`${failed}: ${err.status} ${err.message}`);
      return res.status(err.status).json({ error: err.message, ...err.extra });
    }
    if (err.type === "entity.parse.failed") {
      logger.warn(`${failed}: 400 invalid JSON`);
      return res.status(400).json({ error: "invalid JSON" });
    }
    logger.error(`${failed}: 500 ${err.message}`, err);
    res.status(500).json({ error: "internal error" });
  };
}
