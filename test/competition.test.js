const assert = require('node:assert/strict');
const { after, before, describe, it } = require('node:test');
const {
  Competition,
  Question,
  User,
  createClass,
  createQuestions,
  createUser,
  pretendStartedAgo,
  scheduler,
  sleep,
  solve,
  startServer,
  until,
} = require('./helpers/server');

let api;
before(async () => {
  api = await startServer();
  scheduler.start();
});
after(() => api.stop());

const as = (person) => ({ token: person.token });

const createCompetition = async (teacher, { count = 4, ...extra } = {}) => {
  const result = await api.post(
    '/competition/create',
    { title: 'Friday battle', timer: 120, questions: await createQuestions(count), ...extra },
    as(teacher),
  );
  assert.equal(result.message, 'success', JSON.stringify(result));
  return String(result.competition._id);
};

/** A started competition whose countdown is already over. */
const startCompetition = async (teacher, students, options) => {
  const id = await createCompetition(teacher, options);
  for (const student of students) {
    const joined = await api.post(`/competition/${id}/join`, {}, as(student));
    assert.equal(joined.message, 'success', JSON.stringify(joined));
  }
  const started = await api.post(`/competition/${id}/start`, {}, as(teacher));
  assert.equal(started.message, 'success', JSON.stringify(started));
  await pretendStartedAgo(id, 1000);
  return id;
};

const details = async (id, person) =>
  (await api.get(`/competition/${id}/details`, as(person))).competition;

/** Answers `right` questions correctly and `wrong` ones incorrectly. */
const answersFor = (competition, right, wrong = 0) =>
  competition.questions.slice(0, right + wrong).map((question, index) => ({
    question: question._id,
    studentAnswer: index < right ? solve(question) : '99',
  }));

const submit = async (id, student, { right, wrong = 0, finished = false, finishedAt }) =>
  api.post(
    `/competition/${id}/score`,
    { answers: answersFor(await details(id, student), right, wrong), finished, finishedAt },
    as(student),
  );

const meIn = (competition, student) =>
  competition.participants.find((player) => player.student._id === student.id);

describe('a whole competition', () => {
  it('ranks by correct answers, then by time, and pays the podium once', async () => {
    const { teacher, students } = await createClass(4);
    const [ali, sara, omar, lina] = students;
    const id = await startCompetition(teacher, students);

    await submit(id, ali, { right: 3, wrong: 1, finished: true });
    await sleep(20);
    await submit(id, sara, { right: 4, finished: true });
    await sleep(20);
    await submit(id, omar, { right: 4, finished: true });
    // Lina never answers and is still on the page, so the teacher ends it
    await details(id, lina);

    const ended = await Promise.all([
      api.post(`/competition/${id}/finish`, {}, as(teacher)),
      api.post(`/competition/${id}/finish`, {}, as(teacher)),
      api.post(`/competition/${id}/finish`, {}, as(teacher)),
    ]);
    ended.forEach((result) => assert.equal(result.message, 'success'));
    assert.equal(ended.filter((result) => !result.alreadyFinished).length, 1);

    const results = await details(id, lina);
    assert.deepEqual(
      results.participants.map((player) => [player.student.userName, player.rank, player.score]),
      [
        [sara.user.userName, 1, 4],
        [omar.user.userName, 2, 4],
        [ali.user.userName, 3, 3],
        [lina.user.userName, 4, 0],
      ],
    );
    const coins = async (person) => (await User.findById(person.id)).coins;
    await until(async () => (await coins(ali)) > 0, { what: 'coins' });
    assert.deepEqual(await Promise.all([sara, omar, ali, lina].map(coins)), [50, 30, 10, 0]);
    // Two tries at paying again change nothing
    await require('../src/modules/competition/finalize').payCoins(id);
    assert.equal(await coins(sara), 50);
  });

  it('ends by itself as soon as everybody has handed in', async () => {
    const { teacher, students } = await createClass(2);
    const id = await startCompetition(teacher, students);
    await submit(id, students[0], { right: 4, finished: true });
    await sleep(1300);
    assert.equal((await details(id, teacher)).status, 'active', 'one player is still busy');
    await submit(id, students[1], { right: 2, wrong: 2, finished: true });
    await until(async () => (await details(id, teacher)).status === 'finished', {
      what: 'the end',
    });
  });

  it('does not wait for a player who left without answering', async () => {
    const { teacher, students } = await createClass(2);
    const id = await createCompetition(teacher);
    // Entered by the teacher, but the tablet of the second one never opened the page
    const summoned = await api.post(
      `/competition/${id}/summon`,
      { studentIds: students.map((student) => student.id) },
      as(teacher),
    );
    assert.equal(summoned.added, 2);
    await api.post(`/competition/${id}/start`, {}, as(teacher));
    await pretendStartedAgo(id, 1000);
    await submit(id, students[0], { right: 4, finished: true });
    await until(async () => (await details(id, teacher)).status === 'finished', {
      what: 'the end',
    });
  });

  it('ends on time without the teacher, and refuses late answers', async () => {
    const { teacher, students } = await createClass(1);
    const [ali] = students;
    const id = await startCompetition(teacher, students);
    const sheet = answersFor(await details(id, ali), 2);
    await submit(id, ali, { right: 1 });
    await pretendStartedAgo(id, 120 * 1000 + 7000);
    await until(async () => (await Competition.findById(id)).status === 'finished', {
      what: 'the end',
    });
    const late = await api.post(`/competition/${id}/score`, { answers: sheet }, as(ali));
    assert.equal(late.code, 'COMPETITION_FINISHED');
    const me = meIn(await details(id, ali), ali);
    assert.equal(me.score, 1);
    const { startedAt } = await Competition.findById(id);
    assert.equal(
      new Date(me.finishedAt).getTime() - startedAt.getTime(),
      120 * 1000,
      'the time is the length of the competition, not the moment it was closed',
    );
  });

  it('continues after a restart in the middle of ending', async () => {
    const { teacher, students } = await createClass(1);
    const id = await startCompetition(teacher, students);
    await submit(id, students[0], { right: 3 });
    // The server stopped right after closing the competition
    await Competition.updateOne({ _id: id }, { endedAt: new Date() });
    scheduler.unwatch(id);
    scheduler.start();
    await until(async () => (await Competition.findById(id)).status === 'finished', {
      what: 'the end',
    });
    await until(async () => (await User.findById(students[0].id)).coins === 50, { what: 'coins' });
  });

  it('clears up what was left running long ago, without keeping others waiting', async () => {
    const { teacher, students } = await createClass(1);
    const longAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
    const leftovers = await Competition.insertMany(
      Array.from({ length: 80 }, (_, i) => ({
        title: `Forgotten ${i}`,
        createdBy: teacher.id,
        status: 'active',
        timer: 300,
        startedAt: longAgo,
        createdAt: longAgo,
        participants: [{ student: students[0].id }],
      })),
    );
    const id = await startCompetition(teacher, students);
    scheduler.start(); // as after a restart
    await submit(id, students[0], { right: 4, finished: true });
    await until(async () => (await Competition.findById(id)).status === 'finished', {
      what: 'the end of the one that matters now',
      timeout: 2500,
    });
    const ids = leftovers.map((item) => item._id);
    await until(async () => !(await Competition.exists({ _id: { $in: ids }, status: 'active' })), {
      what: 'the end of the forgotten ones',
    });
    const { endedAt } = await Competition.findById(ids[0]);
    assert.equal(endedAt - longAgo, (300 + 6) * 1000, 'ended when its time was up');
  });

  it('keeps the results when a question is changed or deleted later', async () => {
    const { teacher, students } = await createClass(1);
    const id = await startCompetition(teacher, students);
    await submit(id, students[0], { right: 4, finished: true });
    await until(async () => (await Competition.findById(id)).status === 'finished', {
      what: 'the end',
    });
    const { questions } = await Competition.findById(id);
    await Question.deleteOne({ _id: questions[0] });
    await Question.updateOne({ _id: questions[1] }, { correctAnswer: '1234' });

    const report = await details(id, teacher);
    assert.equal(report.questionsCount, 4);
    assert.equal(report.questions.length, 4);
    assert.equal(report.participants[0].score, 4);
  });
});

describe('fair play', () => {
  it('never tells a player whether an answer is right while it runs', async () => {
    const { teacher, students } = await createClass(2);
    const [ali, sara] = students;
    const id = await startCompetition(teacher, students);
    const reply = await submit(id, ali, { right: 1, wrong: 1 });
    assert.equal(reply.message, 'success');
    assert.equal(reply.totalAnswered, 2);

    const seen = JSON.stringify([
      reply,
      await details(id, ali),
      await details(id, sara),
      await api.get(`/competition/${id}/status`, as(ali)),
    ]);
    ['isCorrect', '"score"', 'wrongAnswers', 'correctAnswer', 'correctPicAnswer'].forEach((word) =>
      assert.ok(!seen.includes(word), `${word} is visible during the competition`),
    );
    assert.ok(!/"answer":/.test(seen), 'the typed answers of the questions are visible');
    // The teacher does see it
    assert.equal(meIn(await details(id, teacher), ali).score, 1);
  });

  it('hides the real question ids, which would open the answers elsewhere', async () => {
    const { teacher, students } = await createClass(1);
    const id = await startCompetition(teacher, students);
    const real = (await Competition.findById(id)).questions.map(String);
    const shown = (await details(id, students[0])).questions.map((question) => question._id);
    assert.equal(shown.length, 4);
    shown.forEach((questionId) => assert.ok(!real.includes(questionId)));
  });

  it('gives the questions only to players, and not before the start', async () => {
    const { teacher, students } = await createClass(2);
    const id = await createCompetition(teacher);
    await api.post(`/competition/${id}/join`, {}, as(students[0]));
    const lobby = await details(id, students[0]);
    assert.equal(lobby.questions.length, 0);
    assert.equal(lobby.questionsCount, 4);
    await api.post(`/competition/${id}/start`, {}, as(teacher));
    assert.equal((await details(id, students[0])).questions.length, 4);
    assert.equal((await details(id, students[1])).questions.length, 0, 'an onlooker');
  });

  it('keeps the same order of questions and choices after a refresh', async () => {
    const { teacher, students } = await createClass(2);
    const id = await startCompetition(teacher, students, { count: 12, shuffleQuestions: true });
    const order = async (student) =>
      (await details(id, student)).questions.map((q) => [q._id, ...(q.wrongAnswer || [])].join());
    const first = await order(students[0]);
    assert.deepEqual(await order(students[0]), first);
    assert.notDeepEqual(await order(students[1]), first, 'every student has an own order');
  });

  it('does not let a player go on after handing in', async () => {
    const { teacher, students } = await createClass(2);
    const id = await startCompetition(teacher, students);
    await submit(id, students[0], { right: 1, finished: true });
    const again = await submit(id, students[0], { right: 4 });
    assert.equal(again.alreadyFinished, true);
    assert.equal(meIn(await details(id, teacher), students[0]).score, 1);
  });

  it('accepts a finish time only within what is possible', async () => {
    const { teacher, students } = await createClass(3);
    const [early, future, honest] = students;
    const id = await startCompetition(teacher, students);
    await pretendStartedAgo(id, 60 * 1000);
    const start = (await Competition.findById(id)).startedAt.getTime();
    const claim = (ms) => new Date(start + ms).toISOString();
    await submit(id, early, { right: 4, finished: true, finishedAt: claim(-5000) });
    await submit(id, future, { right: 4, finished: true, finishedAt: claim(3600 * 1000) });
    await submit(id, honest, { right: 4, finished: true, finishedAt: claim(58 * 1000) });
    await until(async () => (await Competition.findById(id)).status === 'finished', {
      what: 'the end',
    });
    const results = await details(id, teacher);
    const seconds = (person) => (new Date(meIn(results, person).finishedAt) - start) / 1000;
    assert.ok(seconds(early) >= 39, `claimed to be done before the start: ${seconds(early)}`);
    assert.ok(seconds(future) <= 62, `claimed to be done in the future: ${seconds(future)}`);
    assert.equal(seconds(honest), 58);
  });

  it('reveals the answers after the end, unless the teacher turned that off', async () => {
    for (const showAnswers of [true, false]) {
      const { teacher, students } = await createClass(1);
      const id = await startCompetition(teacher, students, { showAnswers });
      await submit(id, students[0], { right: 1, wrong: 1, finished: true });
      await api.post(`/competition/${id}/finish`, {}, as(teacher));
      const { review } = await details(id, students[0]);
      if (!showAnswers) {
        assert.equal(review, undefined);
        continue;
      }
      assert.deepEqual(
        review.map((item) => [item.studentAnswer, item.isCorrect]),
        [
          [solve(review[0]), true],
          ['99', false],
          [null, false],
          [null, false],
        ],
      );
      review.forEach((item) => assert.equal(item.correctAnswer, solve(item)));
    }
  });
});

describe('many players at once', () => {
  it('loses nobody when a class joins in the same moment, twice each', async () => {
    const { teacher, students } = await createClass(40);
    const id = await createCompetition(teacher);
    const joins = students.flatMap((student) => [
      api.post(`/competition/${id}/join`, {}, as(student)),
      api.post(`/competition/${id}/join`, {}, as(student)),
    ]);
    (await Promise.all(joins)).forEach((result) => assert.equal(result.message, 'success'));
    const { participants } = await details(id, teacher);
    assert.equal(participants.length, 40);
    assert.equal(new Set(participants.map((player) => player.student._id)).size, 40);
  });

  it('saves every answer when all of them answer at the same time', async () => {
    const { teacher, students } = await createClass(25);
    const id = await startCompetition(teacher, students, { count: 10 });
    await Promise.all(
      students.map(async (student, index) => {
        const competition = await details(id, student);
        const right = index % 11;
        for (let done = 1; done <= 10; done += 3) {
          const answers = answersFor(competition, Math.min(done, right), 0).concat(
            competition.questions
              .slice(right, Math.max(right, done))
              .map((question) => ({ question: question._id, studentAnswer: '99' })),
          );
          const saved = await api.post(`/competition/${id}/score`, { answers }, as(student));
          assert.equal(saved.message, 'success', JSON.stringify(saved));
        }
      }),
    );
    const results = await details(id, teacher);
    students.forEach((student, index) => {
      const me = meIn(results, student);
      assert.equal(me.score, Math.min(index % 11, 10), `score of player ${index}`);
      assert.equal(me.totalAnswered, 10);
    });
  });

  it('keeps the answers of both tabs when a student has two open', async () => {
    const { teacher, students } = await createClass(1);
    const id = await startCompetition(teacher, students, { count: 12 });
    const competition = await details(id, students[0]);
    const one = (question) =>
      api.post(
        `/competition/${id}/score`,
        { answers: [{ question: question._id, studentAnswer: solve(question) }] },
        as(students[0]),
      );
    const replies = [];
    for (let i = 0; i < 12; i += 3) {
      replies.push(...(await Promise.all(competition.questions.slice(i, i + 3).map(one))));
    }
    replies.forEach((reply) => assert.equal(reply.message, 'success', JSON.stringify(reply)));
    assert.equal(meIn(await details(id, teacher), students[0]).score, 12);
  });

  it('starts only once on a double click', async () => {
    const { teacher, students } = await createClass(1);
    const id = await createCompetition(teacher);
    await api.post(`/competition/${id}/join`, {}, as(students[0]));
    const starts = await Promise.all(
      [1, 2, 3].map(() => api.post(`/competition/${id}/start`, {}, as(teacher))),
    );
    assert.equal(starts.filter((result) => result.message === 'success').length, 1);
    await until(async () => (await User.findById(teacher.id)).coins > 0, { what: 'coins' });
    assert.equal((await User.findById(teacher.id)).coins, 200);
  });
});

describe('creating', () => {
  it('refuses a competition nobody could win', async () => {
    const { teacher } = await createClass(0);
    const create = (body) => api.post('/competition/create', body, as(teacher));
    const questions = await createQuestions(2);
    assert.equal((await create({ title: '  ', questions })).status, 400);
    assert.equal((await create({ title: 'x', questions: [] })).status, 400);
    assert.equal((await create({ title: 'x', questions: ['nonsense', null] })).status, 400);

    const broken = await Question.create({ question: '?', typeOfAnswer: 'MCQ', questionPoints: 1 });
    assert.equal((await create({ title: 'x', questions: [broken._id] })).status, 400);
    const mixed = await create({ title: 'x', questions: [...questions, broken._id, questions[0]] });
    assert.equal(mixed.skippedQuestions, 1);
    assert.equal(mixed.competition.questions.length, 2);
  });

  it('understands the length the way teachers type it', async () => {
    const { teacher } = await createClass(0);
    const lengthOf = async (timer) => {
      const id = await createCompetition(teacher, { timer });
      return (await Competition.findById(id)).timer;
    };
    assert.equal(await lengthOf(5), 300, '5 means five minutes');
    assert.equal(await lengthOf(90), 90);
    assert.equal(await lengthOf(20), 60, 'never shorter than a minute');
    assert.equal(await lengthOf('abc'), 300);
    assert.equal(await lengthOf(999999), 7200);
  });

  it('can be done by schools and IT, but not by students', async () => {
    const { school, students } = await createClass(1);
    const it = await createUser('IT', { createdBy: school.id });
    await createCompetition(school);
    await createCompetition(it);
    const refused = await api.post(
      '/competition/create',
      { title: 'x', questions: await createQuestions(1) },
      as(students[0]),
    );
    assert.notEqual(refused.message, 'success');
  });

  it('gives no coins for lobbies that never start', async () => {
    const { teacher } = await createClass(0);
    await createCompetition(teacher);
    await createCompetition(teacher);
    assert.equal((await User.findById(teacher.id)).coins, 0);
  });
});

describe('joining', () => {
  it('needs a valid login and always uses that identity', async () => {
    const { teacher, students } = await createClass(2);
    const id = await createCompetition(teacher);
    assert.equal((await api.post(`/competition/${id}/join`, {})).code, 'AUTH');
    assert.equal((await api.post(`/competition/${id}/join`, {}, { token: 'x' })).status, 401);
    await api.post(`/competition/${id}/join`, { studentId: students[1].id }, as(students[0]));
    const { participants } = await details(id, teacher);
    assert.deepEqual(
      participants.map((player) => player.student._id),
      [students[0].id],
    );
  });

  it('is closed after the start, but a player may come back', async () => {
    const { teacher, students } = await createClass(2);
    const id = await startCompetition(teacher, [students[0]]);
    assert.equal((await api.post(`/competition/${id}/join`, {}, as(students[1]))).code, 'STARTED');
    const back = await api.post(`/competition/${id}/join`, {}, as(students[0]));
    assert.equal(back.alreadyJoined, true);
    assert.equal((await api.post(`/competition/${id}/join`, {}, as(teacher))).code, 'HOST');
  });

  it('lets the teacher bring in a late student while it runs', async () => {
    const { teacher, students } = await createClass(2);
    const id = await startCompetition(teacher, [students[0]]);
    const added = await api.post(
      `/competition/${id}/summon`,
      { studentIds: [students[1].id] },
      as(teacher),
    );
    assert.equal(added.message, 'success');
    const saved = await submit(id, students[1], { right: 2 });
    assert.equal(saved.message, 'success');
  });

  it("only lets a teacher bring in the teacher's own students", async () => {
    const mine = await createClass(1);
    const other = await createClass(1);
    const id = await createCompetition(mine.teacher);
    const refused = await api.post(
      `/competition/${id}/summon`,
      { studentIds: [other.students[0].id, other.teacher.id] },
      as(mine.teacher),
    );
    assert.equal(refused.status, 404);
    const notHost = await api.post(
      `/competition/${id}/summon`,
      { studentIds: [other.students[0].id] },
      as(other.teacher),
    );
    assert.equal(notHost.status, 403);
  });

  it('keeps a removed student out until the teacher calls the student back', async () => {
    const { teacher, students } = await createClass(1);
    const [ali] = students;
    const id = await createCompetition(teacher);
    await api.post(`/competition/${id}/join`, {}, as(ali));
    const kicked = await api.post(
      `/competition/${id}/remove-participant`,
      { studentId: ali.id },
      as(teacher),
    );
    assert.equal(kicked.message, 'success');
    assert.equal(kicked.competition.participants.length, 0);
    assert.equal((await api.post(`/competition/${id}/join`, {}, as(ali))).code, 'REMOVED');
    assert.equal((await api.get(`/competition/${id}/status`, as(ali))).isRemoved, true);
    // The older app sends one student id to the join address
    await api.post(`/competition/${id}/join`, { studentId: ali.id }, as(teacher));
    assert.equal((await api.post(`/competition/${id}/join`, {}, as(ali))).alreadyJoined, true);
  });

  it('works with the short code, only while it is open', async () => {
    const { teacher, students } = await createClass(1);
    const id = await createCompetition(teacher);
    const { code } = await details(id, teacher);
    assert.match(code, /^\d{6}$/);
    assert.equal((await details(id, students[0])).code, undefined);
    const typed = `${code.slice(0, 3)} ${code.slice(3)}`;
    const found = await api.get(`/competition/code/${encodeURIComponent(typed)}`, as(students[0]));
    assert.equal(found.competition._id, id);
    await api.del(`/competition/${id}`, as(teacher));
    assert.equal((await api.get(`/competition/code/${code}`, as(students[0]))).status, 404);
  });
});

describe('lists', () => {
  it('offers a student the open competitions of the own teachers and school only', async () => {
    const { school, teacher, students } = await createClass(1);
    const stranger = await createClass(0);
    const mine = await createCompetition(teacher, { title: 'From my teacher' });
    const ofSchool = await createCompetition(school, { title: 'From my school' });
    await createCompetition(stranger.teacher, { title: 'Somebody else' });

    const open = await api.get('/competition/open', as(students[0]));
    assert.deepEqual(open.lobbies.map((item) => item._id).sort(), [mine, ofSchool].sort());
    assert.equal(open.lobbies[0].joined, false);

    await api.post(`/competition/${mine}/join`, {}, as(students[0]));
    await api.post(`/competition/${mine}/start`, {}, as(teacher));
    const running = await api.get('/competition/open', as(students[0]));
    assert.deepEqual(
      running.running.map((item) => item._id),
      [mine],
    );
    assert.deepEqual(
      running.lobbies.map((item) => item._id),
      [ofSchool],
    );
  });

  it('shows students their results and teachers a light list', async () => {
    const { teacher, students } = await createClass(2);
    const id = await startCompetition(teacher, students);
    await submit(id, students[0], { right: 1, finished: true });
    await submit(id, students[1], { right: 3, finished: true });
    await api.post(`/competition/${id}/finish`, {}, as(teacher));

    const [result] = (await api.get('/competition/my-results', as(students[0]))).competitions;
    assert.deepEqual(
      [result._id, result.rank, result.score, result.questionsCount, result.participantsCount],
      [id, 2, 1, 4, 2],
    );
    assert.equal(result.coinsAwarded, 30);

    const { competitions } = await api.get('/competition/teacher-list', as(teacher));
    assert.equal(competitions[0].winnerName, students[1].user.userName);
    assert.equal(competitions[0].participants.length, 2);
    assert.ok(!JSON.stringify(competitions).includes('studentAnswer'));
  });
});

describe('host controls', () => {
  it('adds time for everybody', async () => {
    const { teacher, students } = await createClass(1);
    const id = await startCompetition(teacher, students);
    const before = (await api.get(`/competition/${id}/status`, as(students[0]))).remainingSeconds;
    const longer = await api.post(`/competition/${id}/add-time`, { seconds: 60 }, as(teacher));
    assert.equal(longer.competition.timer, 180);
    const after = (await api.get(`/competition/${id}/status`, as(students[0]))).remainingSeconds;
    assert.ok(after - before >= 58 && after - before <= 60, `${before} → ${after}`);
    for (const seconds of [0, -60, 'x', 99999]) {
      const refused = await api.post(`/competition/${id}/add-time`, { seconds }, as(teacher));
      assert.equal(refused.status, 400);
    }
    await pretendStartedAgo(id, 179.5 * 1000);
    const tooLate = await api.post(`/competition/${id}/add-time`, { seconds: 60 }, as(teacher));
    assert.equal(tooLate.status, 400);
  });

  it('opens a rematch with the same questions', async () => {
    const { teacher, students } = await createClass(1);
    const id = await startCompetition(teacher, students, { showAnswers: false });
    assert.equal((await api.post(`/competition/${id}/rematch`, {}, as(teacher))).status, 400);
    await api.post(`/competition/${id}/finish`, {}, as(teacher));
    const second = (await api.post(`/competition/${id}/rematch`, {}, as(teacher))).competition;
    assert.equal(second.title, 'Friday battle (2)');
    assert.equal(second.status, 'lobby');
    const saved = await Competition.findById(second._id);
    assert.deepEqual(
      saved.questions.map(String),
      (await Competition.findById(id)).questions.map(String),
    );
    assert.equal(saved.settings.showAnswers, false);
  });

  it('deletes lobbies and old competitions, never a running one', async () => {
    const { teacher, students } = await createClass(1);
    const other = await createClass(0);
    const id = await startCompetition(teacher, students);
    assert.equal((await api.del(`/competition/${id}`, as(teacher))).status, 400);
    await api.post(`/competition/${id}/finish`, {}, as(teacher));
    assert.equal((await api.del(`/competition/${id}`, as(other.teacher))).status, 403);
    assert.equal((await api.del(`/competition/${id}`, as(teacher))).message, 'success');
    assert.equal((await api.get(`/competition/${id}/details`, as(teacher))).status, 404);
  });

  it('is only for the host', async () => {
    const { teacher, students } = await createClass(1);
    const other = await createClass(0);
    const id = await createCompetition(teacher);
    await api.post(`/competition/${id}/join`, {}, as(students[0]));
    for (const action of ['start', 'finish', 'add-time', 'rematch', 'remove-participant']) {
      const refused = await api.post(
        `/competition/${id}/${action}`,
        { seconds: 60, studentId: students[0].id },
        as(other.teacher),
      );
      assert.equal(refused.status, 403, action);
      const student = await api.post(`/competition/${id}/${action}`, {}, as(students[0]));
      assert.notEqual(student.message, 'success', action);
    }
  });

  it('needs at least one student', async () => {
    const { teacher } = await createClass(0);
    const id = await createCompetition(teacher);
    const refused = await api.post(`/competition/${id}/start`, {}, as(teacher));
    assert.equal(refused.status, 400);
    assert.match(refused.message, /No students have joined/);
  });
});
