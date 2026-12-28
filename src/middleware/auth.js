const jwt = require('jsonwebtoken');
const userModel = require('../../DB/models/user.model');
const { env } = require('../config/env');
const { checkAndApplyTopsorobanTrial } = require('../services/topsorobanTrial.service');

const MESSAGES = {
  missing: 'this user access token is not found',
  wrongPrefix: 'auth secret key is wrong',
  invalid: 'Your login session is not valid any more. Please log in again.',
  notVerified: 'this account is not verify',
  forbidden: 'You do not have access to complete this operation',
  disabled: 'This account has been disabled',
  expired: 'Your account has been disabled due to trial expiration.',
};

/** Returns the login token of a request, or a `problem` that explains why there is none. */
const readToken = (header) => {
  if (!header) return { problem: MESSAGES.missing };
  if (!env.authPrefix || !header.startsWith(env.authPrefix)) {
    return { problem: MESSAGES.wrongPrefix };
  }
  const token = header.slice(env.authPrefix.length);
  if (!token || token === 'null' || token === 'undefined') return { problem: MESSAGES.missing };
  return { token };
};

/** Finds the user a token belongs to. Resolves to null when the token is not valid. */
const findUserByToken = async (token) => {
  let payload;
  try {
    payload = jwt.verify(token, env.tokenSecret);
  } catch {
    return null;
  }
  return payload && payload.id ? userModel.findById(payload.id) : null;
};

/**
 * Builds a middleware that only lets some roles through and puts the account
 * on `req.userData`.
 *
 * Refusals keep answering with status 200 and a `message`: the website, the
 * admin dashboard and the installed apps all read the message, not the status.
 *
 * @param {string[]|null} roles  allowed roles, or null for every role
 * @param {boolean} checkDisabled      refuse disabled accounts
 * @param {boolean} checkSubscription  refuse accounts whose trial has ended
 */
const requireRole =
  (
    roles,
    { checkDisabled = true, checkSubscription = false, disabledMessage = MESSAGES.forbidden } = {},
  ) =>
  async (req, res, next) => {
    try {
      const { token, problem } = readToken(req.headers.authrization);
      if (problem) return res.json({ message: problem });

      const user = await findUserByToken(token);
      if (!user) return res.status(401).json({ message: MESSAGES.invalid, code: 'AUTH' });
      if (!user.verify) return res.json({ message: MESSAGES.notVerified });
      if (roles && !roles.includes(user.role)) return res.json({ message: MESSAGES.forbidden });
      if (checkDisabled && user.disable) return res.json({ message: disabledMessage });

      if (checkSubscription) {
        const trial = await checkAndApplyTopsorobanTrial(user);
        if (trial.isExpired) return res.json({ message: trial.message || MESSAGES.expired });
      }

      req.userData = user;
      return next();
    } catch (error) {
      return res.status(502).json({ message: error.message });
    }
  };

/** Identifies the user when there is a valid login, and lets everybody through. */
const optionalAuth = async (req, res, next) => {
  try {
    const { token } = readToken(req.headers.authrization);
    const user = token ? await findUserByToken(token) : null;
    if (user && user.verify && !user.disable) req.userData = user;
  } catch (error) {
    console.error('[auth] optional login check failed:', error.message);
  }
  next();
};

// While a competition runs every player calls the server every few seconds. Their
// account is looked up once and remembered for a moment.
const RECENT_USER_MS = 20 * 1000;
const recentUsers = new Map(); // token → { user, expiresAt }

const findRecentUser = async (token) => {
  const known = recentUsers.get(token);
  if (known && known.expiresAt > Date.now()) return known.user;
  const user = await findUserByToken(token);
  if (recentUsers.size > 2000) recentUsers.clear();
  recentUsers.set(token, { user, expiresAt: Date.now() + RECENT_USER_MS });
  return user;
};

/** Any valid login may take part in a competition. The page logs in again on code "AUTH". */
const playerAuth = async (req, res, next) => {
  try {
    const { token } = readToken(req.headers.authrization);
    const user = token ? await findRecentUser(token) : null;
    if (!user || !user.verify || user.disable) {
      return res.status(401).json({
        message:
          'Your login session is not valid any more. Please log in again to take part in the competition.',
        code: 'AUTH',
      });
    }
    req.userData = user;
    return next();
  } catch (error) {
    return res.status(502).json({ message: error.message });
  }
};

const HOST_ROLES = ['Teacher', 'School', 'Grade', 'IT', 'Organization', 'Admin'];

module.exports = {
  adminAuth: requireRole(['Admin'], { checkDisabled: false }),
  teacherAuth: requireRole(['Teacher'], { checkSubscription: true }),
  studentAuth: requireRole(['Student'], { checkSubscription: true }),
  schoolAuth: requireRole(['School', 'Grade']),
  itAuth: requireRole(['IT', 'School', 'Grade']),
  itOrTeacherAuth: requireRole(['IT', 'School', 'Grade', 'Teacher'], { checkSubscription: true }),
  supervisorAuth: requireRole(['Supervisor']),
  /** Everyone who may look at the work of classes and students. */
  followerAuth: requireRole([...HOST_ROLES, 'Supervisor']),
  generalAuth: requireRole(null, {
    checkSubscription: true,
    disabledMessage: MESSAGES.disabled,
  }),
  /** Everyone who may run a live competition. */
  hostAuth: requireRole(HOST_ROLES, { checkSubscription: true }),
  playerAuth,
  optionalAuth,
  findUserByToken,
  readToken,
  HOST_ROLES,
};
