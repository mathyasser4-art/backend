const bcrypt = require('bcryptjs');
const userModel = require('../../DB/models/user.model');
const { getTeacherStudentQuery, idOf } = require('./roster.service');

/** The people and classes a school looks after, and who may change them. */

const PAGE_SIZE = 20;

/** The school somebody works for. A school or grade is its own; a teacher may have none. */
const schoolOf = (user) =>
  ['IT', 'Teacher'].includes(user.role) ? idOf(user.createdBy) : user._id;

/** The students an account may change. */
const studentsOf = async (user) =>
  user.role === 'Teacher'
    ? getTeacherStudentQuery(user._id, schoolOf(user))
    : { role: 'Student', createdBy: schoolOf(user) };

/** The classes an account may change: a teacher's own ones, or all of the school. */
const classesOf = (user) =>
  user.role === 'Teacher'
    ? { $or: [{ teachers: user._id }, { _id: { $in: user.classList || [] } }] }
    : { school: schoolOf(user) };

/** May this account see the homework results of a teacher's students? */
const mayFollowTeacher = async (user, teacherId) => {
  const isTeacher = (id) => String(idOf(id)) === String(teacherId);
  switch (user.role) {
    case 'Admin':
      return true;
    case 'Supervisor':
      return (user.teacherList || []).some(isTeacher);
    case 'School':
    case 'Grade':
    case 'IT':
      return Boolean(await userModel.exists({ _id: teacherId, createdBy: schoolOf(user) }));
    case 'Organization':
      return Boolean(
        await userModel.exists({ _id: teacherId, createdBy: { $in: user.schoolsList || [] } }),
      );
    default:
      return isTeacher(user._id);
  }
};

/**
 * What can be filled in for each kind of account. Role, payment, coins and the
 * school itself are not up to the form: they are ignored when somebody sends them.
 */
const FIELDS = {
  Teacher: ['userName', 'email', 'subject', 'maxStudents'],
  Student: ['userName', 'email', 'class'],
  IT: ['userName', 'email'],
  Supervisor: ['userName', 'email', 'teacherList'],
  School: ['userName', 'email'],
  Grade: ['userName', 'email'],
};

/** Reads an account form. A new password is encrypted; an empty one means "as it was". */
const readForm = async (role, body) => {
  const form = {};
  FIELDS[role].forEach((field) => {
    if (body[field] !== undefined) form[field] = body[field];
  });
  if (body.password) {
    form.password = await bcrypt.hash(String(body.password), Number(process.env.SALTROUNDS));
  }
  return form;
};

/** Opens an account that can log in at once. */
const createAccount = async (role, body, extra = {}) => {
  const form = await readForm(role, body);
  if (!form.password) throw new Error('A password is needed');
  return userModel.create({ ...form, ...extra, role, verify: true });
};

/** Changes an account if it is one of `scope`. Resolves to null when it is not. */
const updateAccount = async (role, id, scope, body) =>
  userModel.findOneAndUpdate({ $and: [{ _id: id, role }, scope] }, await readForm(role, body));

const pageCount = (total, size = PAGE_SIZE) => Math.ceil(total / size);
const skipFor = (pageNumber, size = PAGE_SIZE) =>
  (Math.max(1, Number.parseInt(pageNumber, 10) || 1) - 1) * size;

/** Makes a search text safe to look for, also when it contains signs like ( or *. */
const contains = (text) => ({
  $regex: String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
  $options: 'i',
});

module.exports = {
  PAGE_SIZE,
  classesOf,
  contains,
  createAccount,
  mayFollowTeacher,
  pageCount,
  schoolOf,
  skipFor,
  studentsOf,
  updateAccount,
};
