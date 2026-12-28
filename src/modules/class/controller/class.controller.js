const bcrypt = require('bcryptjs');
const classModel = require('../../../../DB/models/class.model');
const userModel = require('../../../../DB/models/user.model');
const handle = require('../../../middleware/handle');
const { classesOf, schoolOf } = require('../../../services/schoolAccounts');

/** Classes: a school manages all of its classes, a teacher the ones they teach. */

const FIRST_PASSWORD = '1234';
const NOT_FOUND = { message: 'There is no class with this id' };

const allClassesOf = (user) =>
  classModel.find(classesOf(user)).populate({ path: 'teachers', select: 'userName' });

/** Every new class gets one student account with the name of the class. */
const createClassAccount = async (newClass, user) => {
  const name = newClass.class.trim();
  const mailName = name.replace(/[^\w]/g, '') || 'class';
  try {
    await userModel.create({
      // User names have 3 to 45 letters
      userName: (name.length < 3 ? `Class ${name}` : name).slice(0, 45),
      email: `${mailName}_${newClass._id}@student.com`,
      password: await bcrypt.hash(FIRST_PASSWORD, Number(process.env.SALTROUNDS)),
      role: 'Student',
      class: newClass._id,
      verify: true,
      createdBy: newClass.school,
      ...(user.role === 'Teacher' && { teacher: user._id }),
    });
  } catch (error) {
    console.error('[class] the account of a new class was not created:', error.message);
  }
};

/** Puts a teacher into a class. Both sides remember it. */
const joinClass = async (teacher, classId) => {
  await classModel.updateOne({ _id: classId }, { $addToSet: { teachers: teacher._id } });
  await userModel.updateOne({ _id: teacher._id }, { $addToSet: { classList: classId } });
  teacher.classList = [...(teacher.classList || []), classId];
};

const createClass = async (name, user) => {
  const newClass = await classModel.create({ class: name, school: schoolOf(user) });
  if (user.role === 'Teacher') await joinClass(user, newClass._id);
  await createClassAccount(newClass, user);
  return newClass;
};

const addClass = handle(async (req, res) => {
  const name = String(req.body.class || '').trim();
  if (!name) return res.json({ message: 'class is required' });
  if (await classModel.exists({ class: name, school: schoolOf(req.userData) })) {
    return res.json({ message: 'This class name already exists' });
  }
  await createClass(name, req.userData);
  return res.json({ message: 'success', allClasses: await allClassesOf(req.userData) });
});

/** Several classes at once. A teacher joins the ones that exist already. */
const addMultipleClasses = handle(async (req, res) => {
  const { classNames } = req.body;
  if (!Array.isArray(classNames) || classNames.length === 0) {
    return res.json({ message: 'No class names provided' });
  }
  const names = new Set(
    classNames.map((name) => (typeof name === 'string' ? name.trim() : '')).filter(Boolean),
  );

  let createdCount = 0;
  for (const name of names) {
    const existing = await classModel.findOne({ class: name, school: schoolOf(req.userData) });
    if (!existing) {
      await createClass(name, req.userData);
      createdCount += 1;
    } else if (req.userData.role === 'Teacher') {
      await joinClass(req.userData, existing._id);
    }
  }
  return res.json({
    message: 'success',
    allClasses: await allClassesOf(req.userData),
    createdCount,
  });
});

const getAllClass = handle(async (req, res) => {
  res.json({ message: 'success', allClasses: await allClassesOf(req.userData) });
});

const updateClass = handle(async (req, res) => {
  const name = String(req.body.class || '').trim();
  if (!name) return res.json({ message: 'class is required' });
  const updated = await classModel.findOneAndUpdate(
    { $and: [{ _id: req.params.classID }, classesOf(req.userData)] },
    { class: name },
  );
  if (!updated) return res.json(NOT_FOUND);
  return res.json({ message: 'success', allClasses: await allClassesOf(req.userData) });
});

const removeClass = handle(async (req, res) => {
  const { classID } = req.params;
  const removed = await classModel.findOneAndDelete({
    $and: [{ _id: classID }, classesOf(req.userData)],
  });
  if (!removed) return res.json(NOT_FOUND);
  await userModel.updateMany({ classList: classID }, { $pull: { classList: classID } });
  await userModel.updateMany({ class: classID }, { $unset: { class: 1 } });
  return res.json({ message: 'success', allClasses: await allClassesOf(req.userData) });
});

/** The students of one class. */
const getStudent = handle(async (req, res) => {
  const { classID } = req.params;
  const isOwn = await classModel.exists({ $and: [{ _id: classID }, classesOf(req.userData)] });
  if (!isOwn) return res.json(NOT_FOUND);
  const allStudent = await userModel
    .find({ role: 'Student', $or: [{ class: classID }, { classList: classID }] })
    .select('userName email');
  if (allStudent.length === 0) return res.json({ message: 'There are no any student yet.' });
  return res.json({ message: 'success', allStudent });
});

module.exports = {
  addClass,
  addMultipleClasses,
  getAllClass,
  updateClass,
  removeClass,
  getStudent,
};
