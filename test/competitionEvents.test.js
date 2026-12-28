const assert = require('node:assert/strict');
const { after, before, describe, it } = require('node:test');
const { createClass, createUser, startServer } = require('./helpers/server');

let api;
before(async () => {
  api = await startServer();
});
after(() => api.stop());
const as = (person) => ({ token: person.token });

const createCard = async (person, title = 'Spring cup') =>
  (await api.post('/competition-event/create', { title, eventDate: '2030-05-01' }, as(person)))
    .event;
const register = (card, teacher, students) =>
  api.post(
    `/competition-event/${card._id}/register`,
    { studentIds: students.map((student) => student.id) },
    as(teacher),
  );
const namesOn = (event) => event.registrations.map((entry) => entry.student._id).sort();

describe('tournament cards', () => {
  it("keep every teacher's list when several teachers save at once", async () => {
    const { school, teacher, students } = await createClass(3);
    const second = await createUser('Teacher', { createdBy: school.id });
    const others = await Promise.all(
      [1, 2].map(() => createUser('Student', { createdBy: school.id, teacher: second.id })),
    );
    const card = await createCard(school);
    await Promise.all([register(card, teacher, students), register(card, second, others)]);
    let [event] = (await api.get('/competition-event/list', as(school))).events;
    assert.deepEqual(namesOn(event), [...students, ...others].map((s) => s.id).sort());

    // Saving again replaces only the own students
    await register(card, teacher, [students[0]]);
    [event] = (await api.get('/competition-event/list', as(second))).events;
    assert.deepEqual(namesOn(event), [students[0], ...others].map((s) => s.id).sort());
  });

  it('belong to one school', async () => {
    const mine = await createClass(1);
    const other = await createClass(1);
    const card = await createCard(mine.school);
    assert.equal((await api.get('/competition-event/list', as(other.teacher))).events.length, 0);
    assert.equal((await register(card, other.teacher, other.students)).status, 404);
    const path = `/competition-event/${card._id}`;
    assert.equal((await api.put(path, { title: 'x' }, as(other.school))).status, 404);
    assert.equal((await api.del(path, as(other.school))).status, 404);
    // A teacher of the school may not change the school's card
    assert.equal((await api.put(path, { title: 'x' }, as(mine.teacher))).status, 403);
    assert.equal(
      (await api.put(path, { title: 'New name' }, as(mine.school))).event.title,
      'New name',
    );
    assert.equal((await api.del(path, as(mine.school))).message, 'success');
  });

  it("do not accept another teacher's students", async () => {
    const mine = await createClass(1);
    const other = await createClass(1);
    const card = await createCard(mine.teacher);
    const result = await register(card, mine.teacher, [...mine.students, ...other.students]);
    assert.deepEqual(namesOn(result.event), [mine.students[0].id]);
  });

  it('are not for students, and check the date', async () => {
    const { school, students } = await createClass(1);
    const student = students[0];
    assert.equal(
      (await api.post('/competition-event/create', { title: 'x' }, as(student))).status,
      403,
    );
    assert.deepEqual((await api.get('/competition-event/list', as(student))).events, []);
    const wrong = await api.post(
      '/competition-event/create',
      { title: 'x', eventDate: 'someday' },
      as(school),
    );
    assert.equal(wrong.status, 400);
  });
});
