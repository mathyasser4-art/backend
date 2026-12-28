const assert = require('node:assert/strict');
const { after, before, describe, it } = require('node:test');
const { WebSocket } = require('ws');
const {
  createClass,
  createQuestions,
  openLive,
  sleep,
  solve,
  startServer,
  until,
} = require('./helpers/server');

let api;
const open = [];
const connect = async (person) => {
  const page = await openLive(api.port, person && person.token);
  open.push(page);
  return page;
};
const as = (person) => ({ token: person.token });

before(async () => {
  api = await startServer();
});
after(async () => {
  open.forEach((page) => page.close());
  await api.stop();
});

const createLobby = async (teacher) => {
  const result = await api.post(
    '/competition/create',
    { title: 'Live battle', timer: 120, questions: await createQuestions(2) },
    as(teacher),
  );
  return String(result.competition._id);
};

describe('live connection', () => {
  it("invites the teacher's online students, and nobody else", async () => {
    const mine = await createClass(2);
    const other = await createClass(1);
    const [invited, stranger] = [await connect(mine.students[0]), await connect(other.students[0])];
    const guest = await connect(null);
    const id = await createLobby(mine.teacher);

    const { data } = await invited.event('battle-created');
    assert.equal(data.competitionId, id);
    assert.equal(data.teacherName, mine.teacher.user.userName);
    await sleep(100);
    assert.equal(stranger.events('battle-created').length, 0);
    assert.equal(guest.events('battle-created').length, 0);
  });

  it('opens the competition only for the student the teacher called', async () => {
    const { teacher, students } = await createClass(2);
    const [called, other] = [await connect(students[0]), await connect(students[1])];
    const id = await createLobby(teacher);
    await api.post(`/competition/${id}/summon`, { studentIds: [students[0].id] }, as(teacher));
    assert.equal((await called.event('force-join-student')).data.competitionId, id);
    await sleep(100);
    assert.equal(other.events('force-join-student').length, 0);
  });

  it('shows the live scores to the host only', async () => {
    const { teacher, students } = await createClass(1);
    const other = await createClass(0);
    const id = await createLobby(teacher);
    const [host, student, colleague, guest] = [
      await connect(teacher),
      await connect(students[0]),
      await connect(other.teacher),
      await connect(null),
    ];
    assert.equal(await host.follow(`competition-${id}-host`), true);
    assert.equal(await student.follow(`competition-${id}-host`), false);
    assert.equal(await colleague.follow(`competition-${id}-host`), false);
    assert.equal(await guest.follow(`competition-${id}`), false, 'guests are not let in');
    assert.equal(await student.follow(`competition-${id}`), true);
    assert.equal(await student.follow('something-else'), false);

    // The host sees who has the page open, and who joined
    const online = await host.event('presence');
    assert.deepEqual(online.data, { studentId: students[0].id, online: true });
    await api.post(`/competition/${id}/join`, {}, as(students[0]));
    assert.equal((await host.event('student-joined')).data.studentId, students[0].id);

    await api.post(`/competition/${id}/start`, {}, as(teacher));
    const start = (await student.event('start-competition')).data;
    assert.equal(new Date(start.startedAt).getTime() - start.serverNow, 3000);

    await until(async () => Date.now() > new Date(start.startedAt).getTime() - 1400);
    const { competition } = await api.get(`/competition/${id}/details`, as(students[0]));
    const answers = competition.questions.map((question) => ({
      question: question._id,
      studentAnswer: solve(question),
    }));
    await api.post(`/competition/${id}/score`, { answers }, as(students[0]));
    assert.equal((await host.event('score-updated')).data.score, 2);

    student.close();
    await host.waitFor(
      (message) => message.ev === 'presence' && message.data.online === false,
      'the student going offline',
    );
    assert.equal(student.events('score-updated').length, 0);
  });

  it('tells everybody in a finished competition about the rematch', async () => {
    const { teacher, students } = await createClass(1);
    const id = await createLobby(teacher);
    const student = await connect(students[0]);
    await student.follow(`competition-${id}`);
    await api.post(`/competition/${id}/join`, {}, as(students[0]));
    await api.post(`/competition/${id}/start`, {}, as(teacher));
    await api.post(`/competition/${id}/finish`, {}, as(teacher));
    await student.event('competition-finished');
    const { competition } = await api.post(`/competition/${id}/rematch`, {}, as(teacher));
    assert.equal((await student.event('rematch')).data.competitionId, competition._id);
  });

  it('does not accept a wrong login', async () => {
    const page = await connect({ token: 'not-a-token' });
    assert.equal(page.received.find((message) => message.t === 'hello').userId, null);
  });
});

describe('game rooms', () => {
  it('pass messages between the players, but not back to the sender', async () => {
    const [a, b, outsider] = [await connect(null), await connect(null), await connect(null)];
    await a.follow('mathracer-55');
    await b.follow('mathracer-55');
    a.send({ t: 'pub', ch: 'mathracer-55', ev: 'player-progress', data: { id: 'a', distance: 3 } });
    assert.deepEqual((await b.event('player-progress')).data, { id: 'a', distance: 3 });
    // Someone who is not in the room can't speak in it
    outsider.send({ t: 'pub', ch: 'mathracer-55', ev: 'end-race-early', data: {} });
    await sleep(100);
    assert.equal(a.events('player-progress').length, 0, 'an echo would start an endless loop');
    assert.equal(b.events('end-race-early').length, 0);
  });

  it('can not be used to speak in a competition', async () => {
    const { teacher, students } = await createClass(1);
    const id = await createLobby(teacher);
    const [student, host] = [await connect(students[0]), await connect(teacher)];
    await host.follow(`competition-${id}`);
    await student.follow(`competition-${id}`);
    student.send({ t: 'pub', ch: `competition-${id}`, ev: 'competition-finished', data: {} });
    const viaHttp = await api.post('/competition/mathracer/trigger', {
      channelName: `competition-${id}`,
      eventName: 'competition-finished',
      eventData: {},
    });
    assert.equal(viaHttp.status, 403);
    await sleep(100);
    assert.equal(host.events('competition-finished').length, 0);
  });

  it('gives every host an own number, one digit while there are free ones', async () => {
    const hosts = await Promise.all(Array.from({ length: 11 }, () => connect(null)));
    hosts.forEach((host) => host.send({ t: 'room', game: 'tanks' }));
    const codes = await Promise.all(
      hosts.map(async (host) => (await host.waitFor((message) => message.t === 'room')).code),
    );
    assert.equal(new Set(codes).size, 11);
    assert.equal(codes.filter((code) => code.length === 1).length, 9);
  });

  it('still work for older app versions over HTTP', async () => {
    const page = await connect(null);
    await page.follow('tanks-77');
    const sent = await api.post('/competition/mathracer/trigger', {
      channelName: 'tanks-77',
      eventName: 'tanks-joined',
      eventData: { id: 'old' },
    });
    assert.equal(sent.message, 'success');
    assert.equal((await page.event('tanks-joined')).data.id, 'old');
  });

  it('slow down somebody who floods the server', async () => {
    const [noisy, listener] = [await connect(null), await connect(null)];
    await noisy.follow('tanks-88');
    await listener.follow('tanks-88');
    for (let i = 0; i < 1000; i++) noisy.send({ t: 'pub', ch: 'tanks-88', ev: 'x', data: i });
    await sleep(400);
    const passed = listener.events('x').length;
    assert.ok(passed > 50 && passed < 200, `${passed} of 1000 messages went through`);
  });
});

describe('connections', () => {
  it('from other websites are refused', async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${api.port}/live`, {
      headers: { Origin: 'https://evil.example' },
    });
    const outcome = await new Promise((resolve) => {
      socket.on('open', () => resolve('open'));
      socket.on('error', () => resolve('refused'));
    });
    assert.equal(outcome, 'refused');
  });
});
