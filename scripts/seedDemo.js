/**
 * Fills an EMPTY LOCAL database with a small demo school, so the site can be
 * tried and tested without touching real data.
 *
 *   npm run seed:demo
 *
 * Refuses to run against any database that is not on this computer.
 */
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const { env } = require('../src/config/env');
const Chapter = require('../DB/models/chapter.model');
const ClassRoom = require('../DB/models/class.model');
const Question = require('../DB/models/question.model');
const Subject = require('../DB/models/subject.model');
const System = require('../DB/models/system.model');
const Unit = require('../DB/models/unit.model');
const User = require('../DB/models/user.model');

const PASSWORD = 'demo1234';
const CHOOSE = '65a4963482dbaac16d820fc6'; // "Choose" questions, id used by the website
const COMPLETE = '65a4964b82dbaac16d820fc8'; // "Complete" questions
const FOREVER = new Date('2099-12-31T23:59:59Z');

const isLocal = (url) => /^mongodb:\/\/(127\.0\.0\.1|localhost|mongo)(:\d+)?\//.test(url);

const picture = (label, color) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><rect width="200" height="120" fill="${color}"/><text x="100" y="70" font-size="34" text-anchor="middle" fill="#fff">${label}</text></svg>`,
  )}`;

/** A sum the way the site stores it: one number per line, the total never below zero. */
const sum = (seed, rows, max) => {
  const numbers = [];
  let total = 0;
  for (let i = 0; i < rows; i++) {
    const value = 1 + ((seed * 7 + i * 5 + seed * i) % max);
    const signed = i > 0 && i % 2 === 1 && total - value >= 0 ? -value : value;
    numbers.push(signed);
    total += signed;
  }
  return { numbers, total };
};

const asGrid = (numbers) =>
  JSON.stringify(numbers.map((n) => ({ op: n < 0 ? '-' : '+', val: String(Math.abs(n)) })));

const chooseQuestion = (seed) => {
  const { numbers, total } = sum(seed, 4, 9);
  return {
    question: asGrid(numbers),
    typeOfAnswer: 'MCQ',
    correctAnswer: String(total),
    wrongAnswer: [total + 1, total + 2, Math.max(0, total - 1) === total ? total + 5 : total - 1]
      .map(Math.abs)
      .map(String),
    questionPoints: 1,
  };
};

const completeQuestion = (seed) => {
  const { numbers, total } = sum(seed, 3, 9);
  return {
    question: numbers.map(String).join('\n'),
    typeOfAnswer: 'Essay',
    answer: [String(total)],
    questionPoints: 1,
  };
};

const SPECIAL_QUESTIONS = [
  { question: '3 - 8 = ?', typeOfAnswer: 'Essay', answer: ['-5'], questionPoints: 1 },
  { question: '1.5 + 1 = ?', typeOfAnswer: 'Essay', answer: ['2.5'], questionPoints: 1 },
  { question: '500 + 500 = ?', typeOfAnswer: 'Essay', answer: ['1,000'], questionPoints: 1 },
  {
    question: 'Which picture shows 7?',
    typeOfAnswer: 'Graph',
    correctPicAnswer: picture('7', '#16a34a'),
    wrongPicAnswer: [picture('5', '#dc2626'), picture('6', '#2563eb'), picture('8', '#9333ea')],
    questionPoints: 1,
  },
];

const createChapter = async (unit, chapterName, questions) => {
  const chapter = await Chapter.create({ chapterName, unit: unit._id });
  const saved = await Question.insertMany(
    questions.map((question) => ({ ...question, chapter: chapter._id })),
  );
  chapter.questions = saved.map((question) => question._id);
  await chapter.save();
  await Unit.updateOne({ _id: unit._id }, { $push: { chapters: chapter._id } });
};

const createCurriculum = async () => {
  for (const questionTypeID of [CHOOSE, COMPLETE]) {
    const make = questionTypeID === CHOOSE ? chooseQuestion : completeQuestion;
    const subject = await Subject.create({ subjectName: 'Level 1' });
    await System.create({ systemName: 'Soroban', subjects: [subject._id], questionTypeID });
    const unit = await Unit.create({
      unitName: '+- from 1 to 9 (Ones)',
      questionType: questionTypeID,
      subject: subject._id,
    });
    const many = (count, from) => Array.from({ length: count }, (_, i) => make(i + from));
    await createChapter(unit, 'Warm up', many(5, 1));
    await createChapter(unit, 'Speed round', many(20, 6));
    await createChapter(unit, 'Mixed challenge', [
      ...many(3, 30),
      ...SPECIAL_QUESTIONS.filter(
        (q) => (q.typeOfAnswer === 'Graph') === (make === chooseQuestion),
      ),
    ]);
  }
};

const createPeople = async () => {
  const password = await bcrypt.hash(PASSWORD, 4);
  const person = (userName, role, extra = {}) =>
    User.create({
      userName,
      email: `${userName.replace(/\s+/g, '.').toLowerCase()}@demo.test`,
      password,
      role,
      verify: true,
      isPaid: true,
      coins: 100,
      featuresUnlockedUntil: FOREVER,
      ...extra,
    });

  await person('demo.admin', 'Admin');
  const school = await person('Demo Academy', 'School');
  const ofSchool = { createdBy: school._id };
  await person('demo.it', 'IT', ofSchool);
  const mona = await person('Mona Teacher', 'Teacher', ofSchool);
  const omar = await person('Omar Teacher', 'Teacher', ofSchool);

  const classes = await ClassRoom.create([
    { class: 'Class A', school: school._id, teachers: [mona._id] },
    { class: 'Class B', school: school._id, teachers: [omar._id] },
  ]);
  await User.updateOne({ _id: mona._id }, { classList: [classes[0]._id] });
  await User.updateOne({ _id: omar._id }, { classList: [classes[1]._id] });

  const classA = ['Ali', 'Sara', 'يوسف أحمد', 'Lina', 'Adam', 'Nour', 'Hana', 'Karim'];
  const classB = ['Maya', 'Ziad', 'Salma'];
  for (const [names, room, teacher] of [
    [classA, classes[0], mona],
    [classB, classes[1], omar],
  ]) {
    for (const [index, name] of names.entries()) {
      await person(name, 'Student', {
        ...ofSchool,
        class: room._id,
        teacher: teacher._id,
        email: `student${room.class.slice(-1).toLowerCase()}${index + 1}@demo.test`,
      });
    }
  }
};

const run = async () => {
  if (!isLocal(env.mongoUrl)) {
    throw new Error(
      'MONGO_CONNECTION_STRING is not a database on this computer. Nothing was changed.',
    );
  }
  await mongoose.connect(env.mongoUrl);
  if (await User.exists({})) {
    throw new Error('This database already has users. Nothing was changed.');
  }
  await createCurriculum();
  await createPeople();
  console.log(`Demo data is ready. Everybody's password is "${PASSWORD}".`);
  console.log('Teacher: Mona Teacher · Student: Ali · School: Demo Academy');
};

run()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
