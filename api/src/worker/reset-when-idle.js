// Starts the fairness tickets from 1 again whenever the queue is empty, so they never reach BullMQ's
// largest priority in practice.
//
// BullMQ's "drained" alone is not enough: it fires once, when the worker finds nothing left to fetch,
// which with concurrency 5 is while the last jobs are still running. So the check also runs whenever a
// job finishes ("completed", or "failed" for each failed attempt), after BullMQ has moved it off active.

export function resetTicketsWhenIdle({ worker, applyQueue, tickets, logger }) {
  const resetIfIdle = async () => {
    try {
      // reset() is false when another check already did it, so the line is logged once per empty queue.
      if ((await applyQueue.idle()) && (await tickets.reset())) logger.info("Queue drained: fairness clock reset");
    } catch (err) {
      // An event listener that throws would crash the worker; a missed reset only means larger tickets.
      logger.error(`Could not reset the fairness clock: ${err.message}`, err);
    }
  };
  worker.on("drained", resetIfIdle);
  worker.on("completed", resetIfIdle);
  worker.on("failed", resetIfIdle);
}
