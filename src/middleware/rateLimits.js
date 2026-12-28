const rateLimit = require('express-rate-limit');

const MINUTE = 60 * 1000;
const TOO_MANY = { message: 'Too many requests, please try again later' };

/**
 * Students answering in a competition are counted one by one, not per internet
 * connection: a whole classroom shares one address and would otherwise use up
 * its allowance together in the middle of the competition.
 */
const isCompetitionPlay = (req) =>
  req.path.startsWith('/competition/') && !req.path.startsWith('/competition/mathracer');

const hasLogin = (req) => (req.headers.authrization || '').length > 20;

const general = rateLimit({
  windowMs: MINUTE,
  max: 1000,
  message: TOO_MANY,
  skip: isCompetitionPlay,
});

const competitionPlay = rateLimit({
  windowMs: MINUTE,
  max: 300,
  message: TOO_MANY,
  skip: (req) => !isCompetitionPlay(req),
  keyGenerator: (req) => (hasLogin(req) ? `login:${req.headers.authrization}` : `ip:${req.ip}`),
});

/**
 * Slows down guessing of passwords, codes and PINs. Only wrong tries count: a
 * controller sets `res.locals.accepted = true` when the secret was right.
 */
const guessLimit = ({ windowMinutes, max, keyOf }) =>
  rateLimit({
    windowMs: windowMinutes * MINUTE,
    max,
    message: { message: 'Too many wrong attempts. Please wait a few minutes and try again.' },
    keyGenerator: (req) => `${req.ip}|${String(keyOf(req) || '').toLowerCase()}`,
    skipSuccessfulRequests: true,
    requestWasSuccessful: (req, res) => res.locals.accepted === true,
  });

module.exports = {
  general,
  competitionPlay,
  loginLimit: guessLimit({
    windowMinutes: 10,
    max: 15,
    keyOf: (req) => req.body && req.body.email,
  }),
  resetCodeLimit: guessLimit({
    windowMinutes: 15,
    max: 6,
    keyOf: (req) => req.body && req.body.email,
  }),
  pinLimit: guessLimit({ windowMinutes: 15, max: 10, keyOf: () => 'pin' }),
};
