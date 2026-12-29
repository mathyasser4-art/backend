const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const net = require('node:net');
const path = require('node:path');
const { after, test } = require('node:test');
const mongoose = require('mongoose');
const { WebSocket } = require('ws');

const root = path.join(__dirname, '..');
const [base, options = ''] = (process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27017').split('?');
const inQuery = options && `?${options}`;
const host = base.replace(/\/$/, '');
const address = `${host}/abacus_test_${crypto.randomBytes(6).toString('hex')}${inQuery}`;

const freePort = () =>
  new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

/** Runs app.js as its own process, the way the host does. */
const startApp = async (mongoUrl) => {
  const port = await freePort();
  const child = spawn(process.execPath, ['app.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      TOKEN_SECRET_KEY: 'test-secret',
      AUTH_SECRET_KEY: 'prefix',
      MONGO_CONNECTION_STRING: mongoUrl,
    },
  });
  let output = '';
  child.stdout.on('data', (data) => (output += data));
  child.stderr.on('data', (data) => (output += data));
  const ended = new Promise((resolve) => {
    child.on('exit', (code, signal) => resolve({ code, signal, output }));
  });
  after(() => child.kill('SIGKILL'));
  return { child, ended, url: `127.0.0.1:${port}` };
};

const untilHealthy = async (url) => {
  for (let i = 0; i < 100; i++) {
    const response = await fetch(`http://${url}/health`).catch(() => null);
    if (response?.ok) return (await response.json()).database;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('The server did not become healthy');
};

test('without a usable database address it stops at once and says why', async () => {
  const cases = [
    ['', /MONGO_CONNECTION_STRING is missing/],
    ['Cluster0', /MONGO_CONNECTION_STRING is not a MongoDB address/],
    // MongoDB would quietly use an empty database called "test"
    [`${host}/${inQuery}`, /MONGO_CONNECTION_STRING has no database name/],
    [host, /MONGO_CONNECTION_STRING has no database name/],
  ];
  for (const [value, reason] of cases) {
    const { ended } = await startApp(value);
    const { code, output } = await ended;
    assert.equal(code, 1, value);
    assert.match(output, reason);
  }
});

test('an address pasted together with quotes and code around it works', async () => {
  const app = await startApp(`  const connectionString = '${address}';\n`);
  assert.equal(await untilHealthy(app.url), 'connected');
  app.child.kill('SIGTERM');
  assert.equal((await app.ended).code, 0);
  await mongoose.connect(address);
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('when the host stops it, it lets go of the live connections and ends by itself', async () => {
  const app = await startApp(address);
  await untilHealthy(app.url);
  const socket = new WebSocket(`ws://${app.url}/live`);
  await new Promise((resolve, reject) => {
    socket.on('open', resolve);
    socket.on('error', reject);
  });
  const closed = new Promise((resolve) => {
    socket.on('close', resolve);
  });
  const stopped = Date.now();
  app.child.kill('SIGTERM');
  await closed;
  assert.equal((await app.ended).code, 0);
  assert.ok(Date.now() - stopped < 3000, 'it should not wait for its emergency exit');
});
