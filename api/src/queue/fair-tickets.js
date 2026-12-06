// Fair queueing with tickets: self-clocked fair queuing (Golestani, 1994), the same idea as Linux CFS's
// vruntime. Each user is a flow; each application gets a ticket (its virtual finish tag) and the queue
// always serves the smallest ticket. The clock is the ticket of the job that started last, so a user who
// arrives later starts level with everyone else instead of behind (or ahead of) them.
//
// State in Redis: <key>:clock (a number) and <key>:last (a hash: user id -> that user's last ticket).

// Hands out `count` tickets to one user: they start after max(clock, the user's last ticket).
// Returns the first one. A Lua script runs atomically, so two API instances can't hand out the same ticket.
const TAKE = `
local clock = tonumber(redis.call('GET', KEYS[1]) or '0')
local last = tonumber(redis.call('HGET', KEYS[2], ARGV[1]) or '0')
local start = math.max(clock, last)
redis.call('HSET', KEYS[2], ARGV[1], start + tonumber(ARGV[2]))
return start + 1
`;

// A job with this ticket started: move the clock forward to it (never back).
const STARTED = `
local clock = tonumber(redis.call('GET', KEYS[1]) or '0')
if tonumber(ARGV[1]) > clock then redis.call('SET', KEYS[1], ARGV[1]) end
return 0
`;

export function createFairTickets(redis, { key = "fair:apply" } = {}) {
  const clock = `${key}:clock`;
  const last = `${key}:last`;
  return {
    /** `count` consecutive tickets for this user, e.g. [21, 22, 23]. */
    async take(userId, count) {
      const first = Number(await redis.eval(TAKE, 2, clock, last, userId, count));
      return Array.from({ length: count }, (_, i) => first + i);
    },

    /** Called by the worker when a job starts. */
    async started(ticket) {
      await redis.eval(STARTED, 1, clock, ticket);
    },

    /** Everyone starts from 1 again. The worker calls it when the queue is empty. False if already reset. */
    async reset() {
      return (await redis.del(clock, last)) > 0;
    },
  };
}
