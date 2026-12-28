/**
 * Starts the real server on a free port with its own throwaway database.
 * Needs a MongoDB: TEST_MONGO_URL (default mongodb://127.0.0.1:27017).
 */
const crypto = require('node:crypto');
const http = require('node:http');

process.env.TOKEN_SECRET_KEY = 'test-secret';
process.env.AUTH_SECRET_KEY = 'prefix';
process.env.SALTROUNDS = '4';
process.env.ADMIN_VIP_PIN = 'pin-for-tests';
['PUSHER_APP_ID', 'PUSHER_KEY', 'PUSHER_SECRET'].forEach((name) => delete process.env[name]);

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { WebSocket } = require('ws');
const Competition = require('../../DB/models/competition.model');
const Question = require('../../DB/models/question.model');
const User = require('../../DB/models/user.model');
const createApp = require('../../src/createApp');
const scheduler = require('../../src/modules/competition/scheduler');
const { live } = require('../../src/realtime');

const base = process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27017';

const startServer = async () => {
  const [address, options = ''] = base.split('?');
  const name = `abacus_test_${crypto.randomBytes(6).toString('hex')}`;
  await mongoose.connect(`${address.replace(/\/$/, '')}/${name}${options && `?${options}`}`);
  // Unique rules (one competition per code) must be in place before the first test
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));

  const server = http.createServer(createApp());
  live.attach(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}`;

  const call = async (method, path, { token, body, headers } = {}) => {
    const response = await fetch(url + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token && { authrization: `prefix${token}` }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, ...(text ? JSON.parse(text) : {}) };
  };

  return {
    port,
    url,
    get: (path, options) => call('GET', path, options),
    post: (path, body, options) => call('POST', path, { ...options, body }),
    put: (path, body, options) => call('PUT', path, { ...options, body }),
    del: (path, options) => call('DELETE', path, options),
    stop: async () => {
      scheduler.stop();
      live.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    },
  };
};

let counter = 0;
const PASSWORD = 'secret123';
const passwordHash = bcrypt.hashSync(PASSWORD, 4);

/** An account together with its login token. */
const createUser = async (role, extra = {}) => {
  counter += 1;
  const user = await User.create({
    userName: `${role} ${counter}`,
    email: `${role.toLowerCase()}${counter}@test.local`,
    password: passwordHash,
    role,
    verify: true,
    isPaid: true,
    ...extra,
  });
  return { user, id: String(user._id), token: jwt.sign({ id: user._id }, 'test-secret') };
};

/** A school with one teacher and some students who are in the teacher's list. */
const createClass = async (students = 3) => {
  const school = await createUser('School');
  const teacher = await createUser('Teacher', { createdBy: school.id });
  const pupils = [];
  for (let i = 0; i < students; i++) {
    pupils.push(await createUser('Student', { createdBy: school.id, teacher: teacher.id }));
  }
  return { school, teacher, students: pupils };
};

/** Questions "1 + 1", "2 + 1", … Every second one offers choices. */
const createQuestions = async (count = 4) => {
  const questions = await Question.insertMany(
    Array.from({ length: count }, (_, i) => {
      const answer = String(i + 2);
      return i % 2 === 0
        ? { question: `${i + 1} + 1`, typeOfAnswer: 'Essay', answer: [answer], questionPoints: 1 }
        : {
            question: `${i + 1} + 1`,
            typeOfAnswer: 'MCQ',
            correctAnswer: answer,
            wrongAnswer: ['90', '91', '92'],
            questionPoints: 1,
          };
    }),
  );
  return questions.map((question) => String(question._id));
};

/** The right answer to the questions above, from their text. */
const solve = (question) => String(Number(question.question.split(' ')[0]) + 1);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until the check returns something truthy. */
const until = async (check, { timeout = 8000, what = 'condition' } = {}) => {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(40);
  }
};

/** A browser's live connection. */
const openLive = async (port, token) => {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/live`);
  const received = [];
  socket.on('message', (raw) => received.push(JSON.parse(raw.toString())));
  await new Promise((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  const send = (message) => socket.send(JSON.stringify(message));
  const waitFor = (match, what) =>
    until(() => received.find(match), { what: what || 'a live message', timeout: 3000 });
  send({ t: 'hello', token });
  await waitFor((message) => message.t === 'hello', 'hello');
  return {
    socket,
    received,
    send,
    waitFor,
    event: (name) => waitFor((message) => message.t === 'ev' && message.ev === name, name),
    events: (name) => received.filter((message) => message.t === 'ev' && message.ev === name),
    follow: async (channel) => {
      send({ t: 'sub', ch: channel });
      const answer = await waitFor((message) => message.t === 'sub' && message.ch === channel);
      return answer.ok;
    },
    close: () => socket.close(),
  };
};

/** Moves a running competition in time, as if it had started that long ago. */
const pretendStartedAgo = async (competitionId, ms) => {
  const startedAt = new Date(Date.now() - ms);
  const { timer } = await Competition.findByIdAndUpdate(competitionId, { startedAt });
  scheduler.watch(competitionId, startedAt.getTime() + timer * 1000);
  return startedAt;
};

module.exports = {
  PASSWORD,
  Competition,
  Question,
  User,
  createClass,
  createQuestions,
  createUser,
  openLive,
  pretendStartedAgo,
  scheduler,
  sleep,
  solve,
  startServer,
  until,
};
