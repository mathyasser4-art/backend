const answerModel = require('../../../../DB/models/answer.model');
const assignmentModel = require('../../../../DB/models/assignment.model');
const classModel = require('../../../../DB/models/class.model');
const userModel = require('../../../../DB/models/user.model');
const handle = require('../../../middleware/handle');
const { studentsOfHost } = require('../../../services/roster.service');
const {
  PAGE_SIZE,
  contains,
  createAccount,
  pageCount,
  schoolOf,
  skipFor,
  updateAccount,
} = require('../../../services/schoolAccounts');
const { removeAnswers } = require('../../../services/removeAnswers');

/** A school's teachers, and what a teacher sees of the own classes and homework. */

const NOT_FOUND = { message: 'This teacher is not found' };
const LIST_FIELDS = 'userName email subject classList maxStudents';
const LIST_LINKS = [
  { path: 'classList', select: 'class' },
  { path: 'subject', select: 'schoolSubjectName' },
];

const ofSchool = (req) => ({ role: 'Teacher', createdBy: schoolOf(req.userData) });

const sendPage = async (req, res) => {
  const query = ofSchool(req);
  const [allTeachers, numberOfTeacher] = await Promise.all([
    userModel
      .find(query)
      .select(LIST_FIELDS)
      .populate(LIST_LINKS)
      .skip(skipFor(req.params.pageNumber))
      .limit(PAGE_SIZE),
    userModel.countDocuments(query),
  ]);
  res.json({
    message: 'success',
    allTeachers,
    numberOfTeacher,
    totalPage: pageCount(numberOfTeacher),
  });
};

const getTeachers = handle(async (req, res) => {
  if (await userModel.exists(ofSchool(req))) return sendPage(req, res);
  return res.json({ message: 'There is no any teacher yet.' });
});

const addTeacher = handle(async (req, res) => {
  const { userName } = req.body;
  if (await userModel.exists({ ...ofSchool(req), userName })) {
    return res.json({ message: 'This teacher name is already registered' });
  }
  await createAccount('Teacher', req.body, { createdBy: schoolOf(req.userData) });
  return sendPage(req, res);
});

const updateTeacher = handle(async (req, res) => {
  const updated = await updateAccount('Teacher', req.params.TeacherID, ofSchool(req), req.body);
  if (!updated) return res.json(NOT_FOUND);
  return sendPage(req, res);
});

/** The teacher's homework, and the answers to it, go with the teacher. */
const deleteTeacher = handle(async (req, res) => {
  const teacher = await userModel.findOneAndDelete({ ...ofSchool(req), _id: req.params.TeacherID });
  if (!teacher) return res.json(NOT_FOUND);
  const homework = await assignmentModel.distinct('_id', { createdBy: teacher._id });
  await removeAnswers({ assignment: { $in: homework } });
  await assignmentModel.deleteMany({ createdBy: teacher._id });
  await classModel.updateMany({ teachers: teacher._id }, { $pull: { teachers: teacher._id } });
  await userModel.updateMany(
    { teacherList: teacher._id },
    { $pull: { teacherList: teacher._id } },
  );
  return sendPage(req, res);
});

/** A teacher and a class of this school, or a message about what is missing. */
const findPair = async (req) => {
  const school = schoolOf(req.userData);
  const teacher = await userModel.findOne({ ...ofSchool(req), _id: req.params.teacherID });
  if (!teacher) return { problem: NOT_FOUND };
  const theClass = await classModel.findOne({ _id: req.params.classID, school });
  if (!theClass) return { problem: { message: 'This class is not found' } };
  return { teacher, theClass };
};

const studentsInClass = (classID) => ({
  role: 'Student',
  $or: [{ class: classID }, { classList: classID }],
});

const allClassesOfSchool = (req) =>
  classModel
    .find({ school: schoolOf(req.userData) })
    .populate({ path: 'teachers', select: 'userName' });

const addTeacherToClass = handle(async (req, res) => {
  const { teacher, theClass, problem } = await findPair(req);
  if (problem) return res.json(problem);
  if (theClass.teachers.some((id) => id.equals(teacher._id))) {
    return res.json({ message: 'This teacher is already added to this class' });
  }
  await classModel.updateOne({ _id: theClass._id }, { $addToSet: { teachers: teacher._id } });
  await userModel.updateOne({ _id: teacher._id }, { $addToSet: { classList: theClass._id } });
  await userModel.updateMany(studentsInClass(theClass._id), {
    $addToSet: { teacherList: teacher._id },
  });
  return res.json({ message: 'success', allClasses: await allClassesOfSchool(req) });
});

const removeTeacherFromClass = handle(async (req, res) => {
  const { teacher, theClass, problem } = await findPair(req);
  if (problem) return res.json(problem);
  await classModel.updateOne({ _id: theClass._id }, { $pull: { teachers: teacher._id } });
  await userModel.updateOne({ _id: teacher._id }, { $pull: { classList: theClass._id } });
  await userModel.updateMany(studentsInClass(theClass._id), {
    $pull: { teacherList: teacher._id },
  });
  const newClass = await classModel
    .findById(theClass._id)
    .populate({ path: 'teachers', select: 'userName' });
  return res.json({ message: 'success', newClass, allClasses: await allClassesOfSchool(req) });
});

const search = handle(async (req, res) => {
  const allTeachers = await userModel
    .find({ ...ofSchool(req), userName: contains(req.params.searchKey) })
    .select(LIST_FIELDS)
    .populate(LIST_LINKS);
  if (allTeachers.length === 0) {
    return res.json({ message: 'There are no teacher available with this name' });
  }
  return res.json({ message: 'success', allTeachers });
});

const getTeacherToClass = handle(async (req, res) => {
  const allTeachers = await userModel.find(ofSchool(req)).select('userName');
  if (allTeachers.length === 0) return res.json({ message: 'There is no any teacher yet.' });
  return res.json({ message: 'success', allTeachers });
});

/** The classes of the teacher who asks, however the teacher was put into them. */
const getTeacherClass = handle(async (req, res) => {
  const teacher = await userModel
    .findById(req.userData._id)
    .select('classList createdBy')
    .populate({ path: 'classList', select: 'class' })
    .lean();
  const known = teacher.classList || [];
  const added = await classModel
    .find({ teachers: teacher._id, _id: { $nin: known.map((item) => item._id) } })
    .select('class')
    .lean();
  if (added.length) {
    await userModel.updateOne(
      { _id: teacher._id },
      { $addToSet: { classList: { $each: added.map((item) => item._id) } } },
    );
  }
  res.json({ message: 'success', teacherClasess: { ...teacher, classList: [...known, ...added] } });
});

const getAllAssignment = handle(async (req, res) => {
  const allAssignment = await assignmentModel
    .find({ createdBy: req.userData._id })
    .select('-createdBy')
    .populate([
      { path: 'questions', select: '-chapter' },
      { path: 'classes', select: 'class' },
      { path: 'students.solveBy', select: 'userName' },
    ])
    .sort({ _id: -1 });
  res.json({ message: 'success', allAssignment });
});

const GRADES = [
  [90, 'A'],
  [80, 'B'],
  [70, 'C'],
  [60, 'D'],
];
const gradeOf = (percentage) => (GRADES.find(([from]) => percentage >= from) || [0, 'F'])[1];
const twoDecimals = (number) => Math.round(number * 100) / 100;

/** Whose homework counts in a student's history: the own one, or that of all teachers of the school. */
const homeworkFor = async (user) => {
  if (user.role === 'Admin') return {};
  if (user.role === 'Teacher') return { createdBy: user._id };
  return {
    createdBy: {
      $in: await userModel.distinct('_id', { role: 'Teacher', createdBy: schoolOf(user) }),
    },
  };
};

/** All homework results of one student. */
const getStudentHistory = handle(async (req, res) => {
  const { studentID } = req.params;
  const student = await userModel
    .findOne({ _id: studentID, role: 'Student' })
    .select('userName email');
  const answers = await answerModel
    .find({ solveBy: studentID })
    .populate({
      path: 'assignment',
      match: await homeworkFor(req.userData),
      select: 'title totalPoints createdAt',
    })
    .sort({ _id: -1 });
  const own = answers.filter((answer) => answer.assignment);

  const isKnown =
    own.length > 0 ||
    (await userModel.exists({ $and: [{ _id: studentID }, await studentsOfHost(req.userData)] }));
  if (!student || !isKnown) return res.status(404).json({ message: 'Student not found' });

  const assignments = own.map((answer) => {
    const { assignment } = answer;
    const percentage = assignment.totalPoints
      ? ((answer.total || 0) / assignment.totalPoints) * 100
      : 0;
    return {
      _id: answer._id,
      assignmentID: assignment._id,
      assignmentTitle: assignment.title,
      score: answer.total,
      totalPossible: assignment.totalPoints,
      percentage: twoDecimals(percentage),
      grade: gradeOf(percentage),
      completedAt: answer.createdAt || answer.updatedAt || assignment.createdAt,
      totalQuestions: answer.questionsNumber || 0,
      answeredQuestions: answer.questionsNumber || 0,
      timeSpent: answer.time || '0:00',
    };
  });

  const scores = assignments.map((item) => item.percentage);
  const sum = scores.reduce((total, score) => total + score, 0);
  return res.json({
    message: 'success',
    student: { _id: student._id, userName: student.userName, email: student.email },
    assignments,
    statistics: {
      totalAssignments: scores.length,
      averageScore: scores.length ? twoDecimals(sum / scores.length) : 0,
      highestScore: Math.max(0, ...scores),
      lowestScore: scores.length ? Math.min(...scores) : 0,
    },
  });
});

module.exports = {
  addTeacher,
  getTeachers,
  updateTeacher,
  deleteTeacher,
  addTeacherToClass,
  search,
  getTeacherToClass,
  removeTeacherFromClass,
  getTeacherClass,
  getAllAssignment,
  getStudentHistory,
};
