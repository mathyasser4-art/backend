const assignmentModel = require('../../../../DB/models/assignment.model');
const userModel = require('../../../../DB/models/user.model');
const handle = require('../../../middleware/handle');
const {
  createAccount,
  mayFollowTeacher,
  schoolOf,
  updateAccount,
} = require('../../../services/schoolAccounts');

/** Supervisors follow the homework of the teachers their school has chosen for them. */

const ofSchool = (req) => ({ role: 'Supervisor', createdBy: schoolOf(req.userData) });
const teachersOfSchool = (req) => ({ role: 'Teacher', createdBy: schoolOf(req.userData) });
const TEACHERS = { path: 'teacherList', select: 'userName' };

const sendList = async (req, res) => {
  const allSupervisor = await userModel
    .find(ofSchool(req))
    .select('userName email teacherList')
    .populate(TEACHERS);
  res.json({ message: 'success', allSupervisor, numberOfSupervisor: allSupervisor.length });
};

/** The form with only those teachers who work at this school. */
const ownTeachersOnly = async (req) => {
  if (!Array.isArray(req.body.teacherList)) return req.body;
  const teacherList = await userModel.distinct('_id', {
    ...teachersOfSchool(req),
    _id: { $in: req.body.teacherList },
  });
  return { ...req.body, teacherList };
};

const getSupervisor = handle(async (req, res) => {
  if (await userModel.exists(ofSchool(req))) return sendList(req, res);
  return res.json({ message: 'There is no any supervisor yet.' });
});

const addSupervisor = handle(async (req, res) => {
  const { userName } = req.body;
  if (await userModel.exists({ ...ofSchool(req), userName })) {
    return res.json({ message: 'This supervisor name is already registered' });
  }
  await createAccount('Supervisor', await ownTeachersOnly(req), {
    createdBy: schoolOf(req.userData),
  });
  return sendList(req, res);
});

const updateSupervisor = handle(async (req, res) => {
  const { supervisorID } = req.params;
  const form = await ownTeachersOnly(req);
  const updated = await updateAccount('Supervisor', supervisorID, ofSchool(req), form);
  if (!updated) return res.json({ message: 'This supervisor is not found' });
  return sendList(req, res);
});

const deleteSupervisor = handle(async (req, res) => {
  const removed = await userModel.findOneAndDelete({
    ...ofSchool(req),
    _id: req.params.supervisorID,
  });
  if (!removed) return res.json({ message: 'This supervisor is not found' });
  return sendList(req, res);
});

/** The teachers a supervisor can be given. */
const getAllTeachers = handle(async (req, res) => {
  const allTeachers = await userModel.find(teachersOfSchool(req)).select('userName');
  if (allTeachers.length === 0) return res.json({ message: 'There is no any teacher yet.' });
  return res.json({ message: 'success', allTeachers });
});

const supervisorDeatails = handle(async (req, res) => {
  const supervisor = await userModel
    .findById(req.userData._id)
    .select('userName email teacherList')
    .populate(TEACHERS);
  res.json({ message: 'success', supervisor });
});

const getAssignment = handle(async (req, res) => {
  const { teacherID } = req.params;
  if (!(await mayFollowTeacher(req.userData, teacherID))) {
    return res.status(403).json({ message: 'You do not have access to this teacher' });
  }
  const allAssignment = await assignmentModel
    .find({ createdBy: teacherID })
    .select('-questions')
    .sort({ _id: -1 });
  if (allAssignment.length === 0) {
    return res.json({ message: 'There are no assignment available now' });
  }
  return res.json({ message: 'success', allAssignment });
});

module.exports = {
  addSupervisor,
  getSupervisor,
  updateSupervisor,
  deleteSupervisor,
  getAllTeachers,
  supervisorDeatails,
  getAssignment,
};
