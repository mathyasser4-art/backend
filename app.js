const http = require('http');
const { env, settingProblems } = require('./src/config/env');

const problems = settingProblems();
if (problems.length) {
  console.error(`The server can not start: ${problems.join('; ')}. See .env.example.`);
  process.exit(1);
}

const connectDatabase = require('./DB/connection');
const createApp = require('./src/createApp');
const scheduler = require('./src/modules/competition/scheduler');
const { live } = require('./src/realtime');

const server = http.createServer(createApp());
live.attach(server);
server.listen(env.port, () => console.log(`Abacus Heroes API is listening on port ${env.port}`));

connectDatabase(env.mongoUrl).then(() => scheduler.start());

// One forgotten error in a corner of the site must not throw a whole class out
// of a running competition
process.on('unhandledRejection', (error) => console.error('[server] unhandled error:', error));

/** The host is replacing this version: finish what is running, then stop. */
const shutDown = () => {
  scheduler.stop();
  live.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 10 * 1000).unref();
};
process.on('SIGTERM', shutDown);
process.on('SIGINT', shutDown);
