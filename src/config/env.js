/**
 * Every setting the server reads from the environment, in one place.
 * Locally they come from a `.env` file (see .env.example); in production they
 * are set on the hosting service. Secrets never live in the code.
 */
require('dotenv').config();

const REQUIRED = ['MONGO_CONNECTION_STRING', 'TOKEN_SECRET_KEY', 'AUTH_SECRET_KEY'];

const positiveInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

/**
 * The database address inside a pasted value. Hosts keep a value exactly as it
 * was pasted, often with spaces, quotes or a piece of code around it.
 */
const databaseAddress = (value = '') => value.match(/mongodb(?:\+srv)?:\/\/[^\s'"`]+/)?.[0] || '';

/** Without a name MongoDB quietly uses an empty database called "test". */
const hasDatabaseName = (address) => /^[^:]+:\/\/[^/]+\/[^/?]+/.test(address);

// Several controllers read SALTROUNDS straight from process.env.
process.env.SALTROUNDS = String(positiveInt(process.env.SALTROUNDS, 10));

const env = {
  isProduction: process.env.NODE_ENV === 'production',
  port: positiveInt(process.env.PORT, 3000),
  mongoUrl: databaseAddress(process.env.MONGO_CONNECTION_STRING),
  tokenSecret: process.env.TOKEN_SECRET_KEY || '',
  /** Prefix the apps put before the token in the `authrization` header. */
  authPrefix: process.env.AUTH_SECRET_KEY || '',
  adminPin: (process.env.ADMIN_VIP_PIN || '').trim(),
  /** Optional: only needed to reach app versions that still listen to Pusher. */
  pusher: {
    appId: process.env.PUSHER_APP_ID || '',
    key: process.env.PUSHER_KEY || '',
    secret: process.env.PUSHER_SECRET || '',
    cluster: process.env.PUSHER_CLUSTER || 'eu',
  },
};

/** Everything that keeps the server from starting, in words. */
const settingProblems = () => {
  const problems = REQUIRED.filter((name) => !process.env[name]).map(
    (name) => `${name} is missing`,
  );
  if (process.env.MONGO_CONNECTION_STRING && !env.mongoUrl) {
    problems.push('MONGO_CONNECTION_STRING is not a MongoDB address');
  } else if (env.mongoUrl && !hasDatabaseName(env.mongoUrl)) {
    problems.push('MONGO_CONNECTION_STRING has no database name: mongodb+srv://…mongodb.net/NAME');
  }
  return problems;
};

module.exports = { env, settingProblems };
