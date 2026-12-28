const assert = require('node:assert/strict');
const { after, before, describe, it } = require('node:test');
const { PASSWORD, User, createClass, createUser, startServer } = require('./helpers/server');

let api;
before(async () => {
  api = await startServer();
});
after(() => api.stop());
const as = (person) => ({ token: person.token });
const login = (email, password) => api.post('/auth/login', { email, password });

describe('login', () => {
  it("never sends anybody's password, not even scrambled", async () => {
    const { school, students } = await createClass(1);
    const [student] = students;
    const result = await login(student.user.email, PASSWORD);
    assert.equal(result.message, 'success');
    assert.deepEqual(result.createdBy, {
      _id: school.id,
      userName: school.user.userName,
      role: 'School',
    });
    const info = await api.get(`/user/userAuthorize/${student.token}`);
    assert.equal(info.userInfo.userName, student.user.userName);
    assert.ok(!JSON.stringify([result, info]).includes('$2'), 'a password hash was sent');
  });

  it('works with name, e-mail in any case, and phone', async () => {
    const { user } = await createUser('Student', { phone: '01012345678' });
    for (const way of [
      user.userName,
      user.email.toUpperCase(),
      '0101 234 5678',
      ` ${user.email} `,
    ]) {
      assert.equal((await login(way, PASSWORD)).message, 'success', way);
    }
  });

  it('is slowed down after many wrong passwords, for that account only', async () => {
    const [a, b] = [await createUser('Student'), await createUser('Student')];
    const tries = [];
    for (let i = 0; i < 16; i++) tries.push(await login(a.user.email, `wrong${i}`));
    assert.equal(tries[0].message, 'Incorrect username or password');
    assert.equal(tries[15].status, 429);
    assert.equal((await login(b.user.email, PASSWORD)).message, 'success');
  });

  it('copes with accounts without a password and with odd input', async () => {
    const { user } = await createUser('Student', { password: undefined });
    assert.equal((await login(user.email, 'x')).message, 'Incorrect username or password');
    assert.equal(
      (await login({ $ne: null }, { $ne: null })).message,
      'Incorrect username or password',
    );
  });
});

describe('registration', () => {
  const register = (body) =>
    api.post('/auth/register', { password: 'abcd', cPassword: 'abcd', ...body });

  it('can not be used to become an admin or a school', async () => {
    for (const role of ['Admin', 'School', 'Organization', 'IT', 'nonsense']) {
      const result = await register({ userName: `New ${role}`, email: `${role}@x.test`, role });
      assert.equal(result.role, 'Student', role);
    }
    const teacher = await register({ userName: 'New T', email: 't@x.test', role: 'Teacher' });
    assert.equal(teacher.role, 'Teacher');
  });
});

describe('password reset', () => {
  const check = (email, resetPasswordCode) =>
    api.put('/user/checkresetPasswordCode', { email, resetPasswordCode });
  const reset = (email) =>
    api.put('/user/resetPassword', { email, password: 'new-pass', cPassword: 'new-pass' });

  it('needs the code from the e-mail', async () => {
    const { user } = await createUser('Student');
    for (const code of [undefined, null, '', 'undefined', '123456']) {
      assert.equal((await check(user.email, code)).message, 'Invalid verification code');
    }
    assert.notEqual((await reset(user.email)).message, 'success');
    assert.equal((await login(user.email, PASSWORD)).message, 'success');
  });

  it('works once with the right code, and only for a while', async () => {
    const { user } = await createUser('Student');
    await api.post('/user/resetPasswordCode', { email: user.email });
    const { resetPasswordCode } = await User.findById(user._id);
    assert.match(resetPasswordCode, /^\d{6}$/);
    assert.equal((await check(user.email, resetPasswordCode)).message, 'success');
    assert.notEqual((await check(user.email, resetPasswordCode)).message, 'success', 'used twice');
    assert.equal((await reset(user.email)).message, 'success');
    assert.notEqual((await reset(user.email)).message, 'success', 'changed twice');
    assert.equal((await login(user.email, 'new-pass')).message, 'success');

    await api.post('/user/resetPasswordCode', { email: user.email });
    const late = await User.findById(user._id);
    late.resetPasswordExpiresAt = new Date(Date.now() - 1000);
    await late.save();
    assert.notEqual((await check(user.email, late.resetPasswordCode)).message, 'success');
  });

  it('can not be guessed', async () => {
    const { user } = await createUser('Student');
    await api.post('/user/resetPasswordCode', { email: user.email });
    let last;
    for (let i = 0; i < 7; i++) last = await check(user.email, `00000${i}`);
    assert.equal(last.status, 429);
  });
});

describe('account manager', () => {
  const pin = 'pin-for-tests';

  it('opens only with the PIN set on the server', async () => {
    for (const wrong of [undefined, '', '2026', '7788', 'pin-for-test']) {
      assert.equal((await api.post('/user/vip/stats', { pin: wrong })).status, 403);
    }
    assert.equal((await api.post('/user/vip/stats', { pin })).message, 'success');
  });

  it('does not make admins', async () => {
    const created = await api.post('/user/vip/create', {
      pin,
      userName: 'Paid (one)',
      phone: '01111111111',
      password: 'abcd',
      role: 'Admin',
    });
    assert.equal(created.user.role, 'Student');
    const again = await api.post('/user/vip/create', {
      pin,
      userName: 'Paid (one)',
      phone: '01111111111',
      password: 'abcd',
      role: 'Admin',
    });
    assert.equal(again.user.role, 'Student');
    // Characters with a special meaning in searches are just characters
    const found = await api.post('/user/vip/search', { pin, identifier: 'paid (ONE)' });
    assert.equal(found.user.userName, 'Paid (one)');
    assert.equal((await api.post('/user/vip/search', { pin, identifier: '.*' })).status, 404);
  });
});

describe('coins', () => {
  it('can not be spent twice', async () => {
    const buyer = await createUser('Student', { coins: 160 });
    const buys = await Promise.all(
      ['car_red', 'car_red', 'car_purple', 'border_gold'].map((itemId) =>
        api.post('/user/buyItem', { itemId }, as(buyer)),
      ),
    );
    assert.equal(buys.filter((result) => result.message === 'success').length, 1);
    assert.ok((await User.findById(buyer.id)).coins >= 0);
    assert.equal((await api.post('/user/buyItem', { itemId: 'toString' }, as(buyer))).status, 404);
  });

  it('are only given when they are there', async () => {
    const { teacher, students } = await createClass(1);
    await User.updateOne({ _id: teacher.id }, { coins: 100 });
    const tip = (amount) =>
      api.post('/user/tipStudent', { studentId: students[0].id, amount }, as(teacher));
    for (const amount of [-5, 0, 1.5, 'x', '1e999']) assert.equal((await tip(amount)).status, 400);
    const tips = await Promise.all([tip(70), tip(70), tip(70)]);
    assert.equal(tips.filter((result) => result.message === 'success').length, 1);
    assert.equal((await User.findById(teacher.id)).coins, 30);
    assert.equal((await User.findById(students[0].id)).coins, 70);
  });
});

describe('visitors', () => {
  it('are shown to the own school only', async () => {
    const mine = await createClass(1);
    const other = await createClass(1);
    for (const { students, school } of [mine, other]) {
      await api.post('/heartbeat', {
        sessionId: students[0].id,
        userId: students[0].id,
        role: 'Student',
        userName: students[0].user.userName,
        schoolId: school.id,
      });
    }
    assert.notEqual((await api.get('/live-stats')).success, true, 'without login');
    const seen = await api.get('/live-stats', as(mine.school));
    assert.deepEqual(
      seen.users.map((user) => user.userId),
      [mine.students[0].id],
    );
    const history = await api.get('/historical-stats', as(mine.teacher));
    assert.deepEqual(
      history.users.map((user) => user.userId),
      [mine.students[0].id],
    );
    assert.equal((await api.get('/live-stats', as(mine.students[0]))).users.length, 0);
  });
});

describe('homework', () => {
  it('can not be changed or deleted by another teacher', async () => {
    const mine = await createClass(1);
    const other = await createClass(0);
    await api.post(
      '/assignment/createAssignment',
      { title: 'HW', questions: [] },
      as(mine.teacher),
    );
    const [homework] = (await api.get('/teacher/getAssignment', as(mine.teacher))).allAssignment;
    const path = `Assignment/${homework._id}`;
    await api.put(`/assignment/update${path}`, { title: 'stolen' }, as(other.teacher));
    await api.del(`/assignment/delete${path}`, as(other.teacher));
    const [same] = (await api.get('/teacher/getAssignment', as(mine.teacher))).allAssignment;
    assert.equal(same.title, 'HW');
    await api.del(`/assignment/delete${path}`, as(mine.teacher));
    const { allAssignment } = await api.get('/teacher/getAssignment', as(mine.teacher));
    assert.deepEqual(allAssignment, []);
  });
});

describe('a question with a picture', () => {
  const send = async (user, fields, file) => {
    const form = new FormData();
    Object.entries(fields).forEach(([name, value]) => form.append(name, value));
    if (file)
      form.append('image', new Blob(['not really a picture'], { type: file.type }), file.name);
    const response = await fetch(`${api.url}/question/addQuestion`, {
      method: 'POST',
      headers: { authrization: `prefix${user.token}` },
      body: form,
    });
    return response.json();
  };

  it('is saved from a form, and a wrong kind of file is refused', async () => {
    const { teacher } = await createClass(0);
    const { chapter } = await api.post('/chapter/custom', { chapterName: 'Mine' }, as(teacher));
    const fields = {
      chapter: chapter._id,
      question: '3 + 4 = ?',
      typeOfAnswer: 'Essay',
      answer: '7',
      questionPoints: '1',
    };
    const { message, questionData } = await send(teacher, fields);
    assert.equal(message, 'success');
    assert.deepEqual(questionData.answer, ['7']);

    const refused = await send(teacher, fields, { name: 'photo.heic', type: 'image/heic' });
    assert.match(refused.message, /jpeg/);
    const worksheet = await api.get(`/chapter/getChapterQuestion/${chapter._id}`, as(teacher));
    assert.equal(worksheet.chapter.questions.length, 1);
    assert.equal((await api.get('/health')).status, 'healthy');
  });
});

describe('server', () => {
  it('answers in JSON, also when something is wrong', async () => {
    assert.equal((await api.get('/health')).status, 'healthy');
    assert.deepEqual(await api.get('/no-such-page'), { status: 404, message: 'Not found' });
    const response = await fetch(`${api.url}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{broken',
    });
    assert.equal(response.status, 400);
    assert.equal(typeof (await response.json()).message, 'string');
  });
});
