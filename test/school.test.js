const assert = require('node:assert/strict');
const { after, before, describe, it } = require('node:test');
const Answer = require('../DB/models/answer.model');
const Assignment = require('../DB/models/assignment.model');
const ClassModel = require('../DB/models/class.model');
const User = require('../DB/models/user.model');
const { createClass, createQuestions, createUser, startServer } = require('./helpers/server');

let api;
before(async () => {
  api = await startServer();
});
after(() => api.stop());

const as = (account) => ({ token: account.token });
const names = (list) => list.map((item) => item.userName).sort();

/** What nobody may set from a form of the school pages. */
const WISHES = { role: 'Admin', isPaid: true, coins: 9999, createdBy: null, verify: false };
const assertNoWishes = async (id, role, school) => {
  const saved = await User.findById(id).lean();
  assert.equal(saved.role, role);
  assert.equal(saved.coins, 0);
  assert.equal(String(saved.createdBy), school);
  assert.equal(saved.verify, true);
};

describe('a school looks after its own accounts', () => {
  it('adds, changes, finds and deletes teachers', async () => {
    const school = await createUser('School');
    const { allSubject } = await api.post(
      '/schoolSubject/addSchoolSubject',
      { schoolSubjectName: 'Abacus' },
      as(school),
    );
    const form = {
      userName: 'New Teacher (A)',
      email: 'new@school.local',
      password: 'pass1',
      subject: allSubject[0]._id,
      maxStudents: 5,
    };
    assert.equal(
      (await api.get('/teacher/getTeachers/1', as(school))).message,
      'There is no any teacher yet.',
    );
    const added = await api.post('/teacher/addTeacher/1', { ...form, ...WISHES }, as(school));
    assert.equal(added.message, 'success');
    assert.equal(added.numberOfTeacher, 1);
    assert.equal(added.totalPage, 1);
    const [teacher] = added.allTeachers;
    assert.equal(teacher.subject.schoolSubjectName, 'Abacus');
    assert.equal(teacher.maxStudents, 5);
    assert.equal(teacher.password, undefined);
    await assertNoWishes(teacher._id, 'Teacher', school.id);
    assert.equal(
      (await api.post('/teacher/addTeacher/1', form, as(school))).message,
      'This teacher name is already registered',
    );

    const change = { userName: 'Renamed Teacher', email: 'new@school.local', ...WISHES };
    const path = `/teacher/updateTeacher/${teacher._id}/1`;
    assert.deepEqual(names((await api.put(path, change, as(school))).allTeachers), [
      'Renamed Teacher',
    ]);
    await assertNoWishes(teacher._id, 'Teacher', school.id);
    // The password stayed as it was
    const login = await api.post('/auth/login', { email: 'new@school.local', password: 'pass1' });
    assert.notEqual(login.message, 'Incorrect username or password');

    const found = await api.get('/teacher/search/renamed', as(school));
    assert.deepEqual(names(found.allTeachers), ['Renamed Teacher']);
    assert.match((await api.get('/teacher/search/(', as(school))).message, /no teacher/);

    const removed = await api.del(`/teacher/deleteTeacher/${teacher._id}/1`, as(school));
    assert.equal(removed.numberOfTeacher, 0);
    assert.equal(await User.findById(teacher._id), null);
  });

  it('adds, changes, finds and deletes students, and so do its teachers', async () => {
    const { school, teacher } = await createClass(0);
    const add = (user, name, extra) =>
      api.post(
        '/student/addStudent/1',
        { userName: name, email: `${name}@school.local`, password: 'pass1', ...extra },
        as(user),
      );
    assert.equal((await add(school, 'By School', WISHES)).numberOfStudent, 1);
    const byTeacher = await add(teacher, 'By Teacher');
    assert.deepEqual(names(byTeacher.allStudent), ['By Teacher']);
    const [pupil] = byTeacher.allStudent;
    await assertNoWishes(pupil._id, 'Student', school.id);

    const list = await api.get('/student/getStudent/1?limit=1', as(school));
    assert.equal(list.numberOfStudent, 2);
    assert.equal(list.totalPage, 2);
    assert.equal(list.allStudent.length, 1);
    const everybody = await api.get('/student/getStudent/1?all=true', as(school));
    assert.equal(everybody.allStudent.length, 2);
    assert.equal(everybody.totalPage, 1);

    const path = `/student/updateStudent/${pupil._id}/1`;
    const renamed = await api.put(path, { userName: 'New Name', ...WISHES }, as(teacher));
    assert.deepEqual(names(renamed.allStudent), ['New Name']);
    await assertNoWishes(pupil._id, 'Student', school.id);
    const found = await api.get('/student/search/new', as(teacher));
    assert.deepEqual(names(found.allStudent), ['New Name']);
    assert.equal(
      (await api.del(`/student/deleteStudent/${pupil._id}/1`, as(teacher))).numberOfStudent,
      0,
    );
  });

  it('keeps to the number of students a teacher may have', async () => {
    const { teacher } = await createClass(1);
    await User.updateOne({ _id: teacher.id }, { maxStudents: 1 });
    const answer = await api.post(
      '/student/addStudent/1',
      { userName: 'One too many', email: 'x@school.local', password: 'pass1' },
      as(teacher),
    );
    assert.match(answer.message, /limit of 1/);
  });

  it('looks after IT staff, supervisors and subjects', async () => {
    const { school, teacher } = await createClass(0);
    const stranger = await createUser('Teacher');
    const person = (userName) => ({ userName, email: `${userName}@s.local`, password: 'pass1' });

    const it1 = (await api.post('/it/addIT', { ...person('it one'), ...WISHES }, as(school)))
      .allIT[0];
    await assertNoWishes(it1._id, 'IT', school.id);
    const changed = await api.put(`/it/updateIT/${it1._id}`, { userName: 'it two' }, as(school));
    assert.deepEqual(names(changed.allIT), ['it two']);
    assert.equal((await api.del(`/it/deleteIT/${it1._id}`, as(school))).numberOfIt, 0);

    const team = { ...person('sup one'), teacherList: [teacher.id, stranger.id] };
    const [supervisor] = (await api.post('/supervisor/addSupervisor', team, as(school)))
      .allSupervisor;
    assert.deepEqual(names(supervisor.teacherList), [teacher.user.userName]);
    const path = `/supervisor/updateSupervisor/${supervisor._id}`;
    const updated = await api.put(path, { userName: 'sup two' }, as(school));
    assert.equal(updated.allSupervisor[0].teacherList.length, 1);
    const gone = await api.del(`/supervisor/deleteSupervisor/${supervisor._id}`, as(school));
    assert.equal(gone.numberOfSupervisor, 0);

    const subjects = await api.post(
      '/schoolSubject/addSchoolSubject',
      { schoolSubjectName: 'Math' },
      as(school),
    );
    const { _id } = subjects.allSubject[0];
    const renamed = await api.put(
      `/schoolSubject/updateSchoolSubject/${_id}`,
      { schoolSubjectName: 'Mental maths' },
      as(school),
    );
    assert.equal(renamed.allSubject[0].schoolSubjectName, 'Mental maths');
    const none = await api.del(`/schoolSubject/removeSchoolSubject/${_id}`, as(school));
    assert.deepEqual(none.allSubject, []);
  });
});

describe('classes', () => {
  it('are made by the school or a teacher, each with an account', async () => {
    const { school, teacher } = await createClass(0);
    const bySchool = await api.post('/class/addClass', { class: 'Red' }, as(school));
    assert.deepEqual(
      bySchool.allClasses.map((item) => item.class),
      ['Red'],
    );
    const names2 = ['1A', ' Red ', 'Blue', 'Blue', ''];
    const many = await api.post('/class/addMultipleClasses', { classNames: names2 }, as(teacher));
    assert.equal(many.createdCount, 2);
    assert.deepEqual(many.allClasses.map((item) => item.class).sort(), ['1A', 'Blue', 'Red']);
    const mine = await api.get('/teacher/getClass', as(teacher));
    assert.equal(mine.teacherClasess.classList.length, 3);

    const blue = many.allClasses.find((item) => item.class === 'Blue');
    const pupils = await api.get(`/class/getStudent/${blue._id}`, as(teacher));
    assert.deepEqual(names(pupils.allStudent), ['Blue']);
    const pupil = pupils.allStudent[0]._id;
    const out = `/student/removeStudentFromClass/${pupil}/${blue._id}`;
    assert.deepEqual((await api.put(out, {}, as(teacher))).allStudent, []);

    const renamed = await api.put(
      `/class/updateClass/${blue._id}`,
      { class: 'Green', school: teacher.id, teachers: [] },
      as(teacher),
    );
    assert.ok(renamed.allClasses.some((item) => item.class === 'Green'));
    const saved = await ClassModel.findById(blue._id).lean();
    assert.equal(String(saved.school), school.id);
    assert.equal(saved.teachers.length, 1);
    const left = await api.del(`/class/removeClass/${blue._id}`, as(teacher));
    assert.equal(left.allClasses.length, 2);
  });

  it('work for a teacher without a school, too', async () => {
    const teacher = await createUser('Teacher');
    await api.post('/class/addClass', { class: 'Alone 1' }, as(teacher));
    await api.post('/class/addMultipleClasses', { classNames: ['Alone 2'] }, as(teacher));
    const { allClasses } = await api.get('/class/getAllClass', as(teacher));
    assert.deepEqual(allClasses.map((item) => item.class).sort(), ['Alone 1', 'Alone 2']);
  });

  it('get and lose teachers, and their students notice', async () => {
    const { school, teacher } = await createClass(0);
    const [red] = (await api.post('/class/addClass', { class: 'Red' }, as(school))).allClasses;
    const pair = `/teacher/addTeacherToClass/${red._id}/${teacher.id}`;
    assert.equal((await api.put(pair, {}, as(school))).allClasses[0].teachers.length, 1);
    assert.match((await api.put(pair, {}, as(school))).message, /already added/);
    const pupil = await User.findOne({ class: red._id }).lean();
    assert.deepEqual(pupil.teacherList.map(String), [teacher.id]);
    const off = `/teacher/removeTeacherFromClass/${teacher.id}/${red._id}`;
    assert.deepEqual((await api.put(off, {}, as(school))).newClass.teachers, []);
    assert.deepEqual((await User.findById(teacher.id)).classList.map(String), []);
  });
});

describe('another school', () => {
  it('can neither change nor see any of it', async () => {
    const mine = await createClass(1);
    const other = await createClass(0);
    const [red] = (await api.post('/class/addClass', { class: 'Red' }, as(mine.school))).allClasses;
    const staff = await createUser('IT', { createdBy: mine.school.id });
    const chief = await createUser('Supervisor', { createdBy: mine.school.id });
    const { allSubject } = await api.post(
      '/schoolSubject/addSchoolSubject',
      { schoolSubjectName: 'Mine' },
      as(mine.school),
    );
    const before = JSON.stringify(await User.find({ createdBy: mine.school.id }).lean());

    const steal = { userName: 'Stolen', password: 'stolen1', role: 'Admin' };
    const { school, teacher } = other;
    const pupil = mine.students[0].id;
    const attempts = [
      ['put', `/teacher/updateTeacher/${mine.teacher.id}/1`, school],
      ['put', `/teacher/updateTeacher/${pupil}/1`, mine.school],
      ['del', `/teacher/deleteTeacher/${mine.teacher.id}/1`, school],
      ['put', `/teacher/addTeacherToClass/${red._id}/${teacher.id}`, school],
      ['put', `/teacher/addTeacherToClass/${red._id}/${teacher.id}`, mine.school],
      ['put', `/student/updateStudent/${pupil}/1`, school],
      ['put', `/student/updateStudent/${pupil}/1`, teacher],
      ['put', `/student/updateStudent/${mine.teacher.id}/1`, mine.school],
      ['del', `/student/deleteStudent/${pupil}/1`, school],
      ['put', `/it/updateIT/${staff.id}`, school],
      ['del', `/it/deleteIT/${staff.id}`, school],
      ['put', `/supervisor/updateSupervisor/${chief.id}`, school],
      ['del', `/supervisor/deleteSupervisor/${chief.id}`, school],
      ['put', `/class/updateClass/${red._id}`, school],
      ['del', `/class/removeClass/${red._id}`, teacher],
      ['get', `/class/getStudent/${red._id}`, school],
      ['put', `/schoolSubject/updateSchoolSubject/${allSubject[0]._id}`, school],
      ['del', `/schoolSubject/removeSchoolSubject/${allSubject[0]._id}`, school],
      // The admin dashboard's pages only reach schools and organizations
      ['put', `/school/updateSchool/${pupil}`, null],
      ['del', `/school/deleteSchool/${pupil}`, null],
      ['put', `/school/disableSchool/${pupil}`, null],
      ['put', `/organization/updateOrganization/${pupil}`, null],
      ['del', `/organization/deleteOrganization/${pupil}`, null],
    ];
    for (const [method, path, account] of attempts) {
      const options = account ? as(account) : {};
      const answer = await (method === 'put'
        ? api.put(path, steal, options)
        : api[method](path, options));
      assert.notEqual(answer.message, 'success', `${method} ${path}`);
    }
    assert.equal(JSON.stringify(await User.find({ createdBy: mine.school.id }).lean()), before);
    assert.equal(await ClassModel.countDocuments({ _id: red._id, class: 'Red' }), 1);
  });

  it('can not put its students into a class of somebody else', async () => {
    const mine = await createClass(0);
    const other = await createClass(1);
    const [red] = (await api.post('/class/addClass', { class: 'Red' }, as(mine.school))).allClasses;
    const [pupil] = other.students;
    const path = `/student/updateStudent/${pupil.id}/1`;
    await api.put(path, { userName: 'Same', class: red._id }, as(other.school));
    assert.equal((await User.findById(pupil.id)).class, undefined);
  });
});

describe('schools in the admin dashboard', () => {
  it('are opened as a school or grade, never as anything else', async () => {
    const form = { userName: 'Fresh', email: 'fresh@s.local', password: 'pass1' };
    await api.post('/school/addSchool', { ...form, ...WISHES });
    const fresh = await User.findOne({ userName: 'Fresh' }).lean();
    assert.equal(fresh.role, 'Grade');
    assert.equal(fresh.isPaid, false);

    await api.put(`/school/updateSchool/${fresh._id}`, { userName: 'Fresher', ...WISHES });
    const saved = await User.findById(fresh._id).lean();
    assert.equal(saved.userName, 'Fresher');
    assert.equal(saved.role, 'Grade');

    const worker = await createUser('Teacher', { createdBy: fresh._id });
    assert.match((await api.del(`/school/deleteSchool/${fresh._id}`)).message, /many people/);
    await api.put(`/school/disableSchool/${fresh._id}`, {});
    assert.equal((await User.findById(worker.id)).disable, true);
    await api.put(`/school/disableSchool/${fresh._id}`, {});
    assert.equal((await User.findById(worker.id)).disable, false);
    await User.deleteOne({ _id: worker.id });
    assert.equal((await api.del(`/school/deleteSchool/${fresh._id}`)).message, 'success');
  });
});

describe('homework results', () => {
  const giveHomework = async (teacher, pupil) => {
    const [question] = await createQuestions(1);
    const homework = await Assignment.create({
      title: 'Page 5',
      questions: [question],
      totalPoints: 4,
      createdBy: teacher.id,
    });
    await Answer.create({
      assignment: homework._id,
      solveBy: pupil.id,
      total: 3,
      attemptNumber: 1,
    });
    return String(homework._id);
  };

  it('are for the teacher, the school and its supervisors only', async () => {
    const mine = await createClass(1);
    const other = await createClass(1);
    const [pupil] = mine.students;
    const homework = await giveHomework(mine.teacher, pupil);
    const chief = await createUser('Supervisor', {
      createdBy: mine.school.id,
      teacherList: [mine.teacher.id],
    });
    const results = `/assignment/${homework}/student-results`;
    const history = `/teacher/student/${pupil.id}/history`;
    for (const account of [mine.teacher, mine.school]) {
      const seen = await api.get(results, as(account));
      assert.equal(seen.message, 'success');
      const { assignments, statistics } = await api.get(history, as(account));
      assert.equal(assignments[0].grade, 'C');
      assert.equal(assignments[0].percentage, 75);
      assert.equal(statistics.averageScore, 75);
    }
    assert.equal((await api.get(results, as(chief))).message, 'success');
    const list = await api.get(`/supervisor/getAssignment/${mine.teacher.id}`, as(chief));
    assert.equal(list.allAssignment.length, 1);

    for (const account of [other.teacher, other.school, other.students[0], pupil]) {
      assert.notEqual((await api.get(results, as(account))).message, 'success');
      assert.notEqual((await api.get(history, as(account))).message, 'success');
    }
    assert.notEqual((await api.get(results)).message, 'success');
    assert.notEqual((await api.get(history)).message, 'success');
    const foreign = await api.get(`/supervisor/getAssignment/${other.teacher.id}`, as(chief));
    assert.notEqual(foreign.message, 'success');
  });

  it('show an empty history for a student who has not solved anything', async () => {
    const { teacher, students } = await createClass(1);
    const { assignments, statistics } = await api.get(
      `/teacher/student/${students[0].id}/history`,
      as(teacher),
    );
    assert.deepEqual(assignments, []);
    assert.deepEqual(statistics, {
      totalAssignments: 0,
      averageScore: 0,
      highestScore: 0,
      lowestScore: 0,
    });
  });

  it('of a class are shown to who has the class', async () => {
    const mine = await createClass(1);
    const other = await createClass(0);
    const [red] = (await api.post('/class/addClass', { class: 'Red' }, as(mine.school))).allClasses;
    const homework = await giveHomework(mine.teacher, mine.students[0]);
    await Assignment.updateOne({ _id: homework }, { classes: [red._id] });
    const path = `/assignment/class/${red._id}`;
    assert.equal((await api.get(path, as(mine.school))).allAssignment.length, 1);
    assert.notEqual((await api.get(path, as(other.school))).message, 'success');
    assert.notEqual((await api.get(path)).message, 'success');
  });

  it('are deleted together with a teacher', async () => {
    const { school, teacher, students } = await createClass(1);
    const homework = await giveHomework(teacher, students[0]);
    await api.del(`/teacher/deleteTeacher/${teacher.id}/1`, as(school));
    assert.equal(await Assignment.countDocuments({ _id: homework }), 0);
    assert.equal(await Answer.countDocuments({ assignment: homework }), 0);
  });
});

describe('the support chat', () => {
  it('is open for visitors, and read only by the staff', async () => {
    const school = await createUser('School');
    const pupil = await createUser('Student');
    const sessionId = 'visitor-1';
    await api.post('/chat/send', { sessionId, text: 'Hello', userPhone: '0100' });
    for (const options of [{}, as(pupil)]) {
      assert.equal((await api.get('/chat/admin/all', options)).chats, undefined);
      const answer = await api.post('/chat/admin/reply', { sessionId, text: 'x' }, options);
      assert.notEqual(answer.message, 'success');
    }
    assert.equal((await api.get('/chat/admin/all', as(school))).chats.length, 1);
    await api.post('/chat/admin/reply', { sessionId, text: 'Hi!' }, as(school));
    const { chat } = await api.get(`/chat/sync/${sessionId}`);
    assert.deepEqual(
      chat.messages.map((message) => message.text),
      ['Hello', 'Hi!'],
    );
  });
});
