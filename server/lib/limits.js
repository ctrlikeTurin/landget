// Per-user limits on actions that write data or notify other people. The global per-IP limit is too loose
// for these: one logged-in account could otherwise flood a seller's inbox or the admins' notifications.
const { rateLimit } = require('express-rate-limit');

const test = process.env.NODE_ENV === 'test';

const perUser = (windowMs, limit, message) => rateLimit({
  windowMs,
  limit: test ? 10000 : limit,
  keyGenerator: (req) => (req.user ? `u${req.user.id}` : 'anon'), // these routes all sit behind requireAuth
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  validate: { keyGeneratorIpFallback: false },
  message: { error: message },
});

module.exports = {
  chatWrites: perUser(10 * 60 * 1000, 60, 'You are sending messages too quickly. Please wait a few minutes.'),
  reportWrites: perUser(60 * 60 * 1000, 10, 'You have sent a lot of reports. Please wait before sending more.'),
};
