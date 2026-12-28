const bcrypt = require('bcryptjs');
const classModel = require('../../../../DB/models/class.model');
const schoolSubjectModel = require('../../../../DB/models/schoolSubject.model');
const userModel = require('../../../../DB/models/user.model');
const handle = require('../../../middleware/handle');
const { createAccount, schoolOf, updateAccount } = require('../../../services/schoolAccounts');

/** The schools themselves, as the admin dashboard shows them. */

const ROLES = ['School', 'Grade'];
const NOT_FOUND = { message: 'This account is not found' };

const findSchool = (id) => userModel.findOne({ _id: id, role: { $in: ROLES } });

const sendList = async (res) => {
  const allSchools = await userModel
    .find({ role: { $in: ROLES } })
    .select('userName email disable role');
  res.json({ message: 'success', allSchools });
};

const getSchool = handle(async (req, res) => {
  if (await userModel.exists({ role: { $in: ROLES } })) return sendList(res);
  return res.json({ message: 'There is no any school yet.' });
});

const addSchool = handle(async (req, res) => {
  const { userName, role } = req.body;
  if (await userModel.exists({ userName })) {
    return res.json({ message: 'This name is already registered' });
  }
  await createAccount(ROLES.includes(role) ? role : 'Grade', req.body);
  return sendList(res);
});

const updateSchool = handle(async (req, res) => {
  const school = await findSchool(req.params.schoolID);
  if (!school) return res.json(NOT_FOUND);
  await updateAccount(school.role, school._id, {}, req.body);
  return sendList(res);
});

/** Only an empty school can be deleted, so nobody is left without one. */
const deleteSchool = handle(async (req, res) => {
  const school = await findSchool(req.params.schoolID);
  if (!school) return res.json(NOT_FOUND);
  if (await userModel.exists({ createdBy: school._id })) {
    return res.json({
      message:
        'There are many people linked to this account, such as teachers, students and it, so delete their accounts first.',
    });
  }
  if (await classModel.exists({ school: school._id })) {
    return res.json({
      message: 'There are many classes linked to this account, so delete this classes first.',
    });
  }
  if (await schoolSubjectModel.exists({ school: school._id })) {
    return res.json({
      message: 'There are many subjects linked to this account, so delete this subjects first.',
    });
  }
  await userModel.deleteOne({ _id: school._id });
  return sendList(res);
});

/** Switches a school off or on again, with everybody in it. */
const disableSchool = handle(async (req, res) => {
  const school = await findSchool(req.params.schoolID);
  if (!school) return res.json(NOT_FOUND);
  const disable = !school.disable;
  await userModel.updateMany(
    { $or: [{ _id: school._id }, { createdBy: school._id }] },
    { disable },
  );
  return sendList(res);
});

const registerTeachers = async (req, res) => {
    try {
        const schoolID = schoolOf(req.userData) || req.userData._id;
        const payload = req.body;
        const teachersArray = Array.isArray(payload) ? payload : (payload.teachers || [payload]);

        const processed = [];

        for (const item of teachersArray) {
            if (!item.teacherName && !item.userName) continue;

            const name = item.teacherName || item.userName;
            let existingTeacher = await userModel.findOne({ userName: name, role: 'Teacher', createdBy: schoolID });

            if (!existingTeacher && item.password) {
                const hashPassword = await bcrypt.hash(item.password, parseInt(process.env.SALTROUNDS) || 10);
                existingTeacher = new userModel({
                    userName: name,
                    email: item.email || `${name.replace(/[^\w]/g, '').toLowerCase()}_${Date.now()}@teacher.com`,
                    password: hashPassword,
                    role: 'Teacher',
                    verify: true,
                    disable: false,
                    createdBy: schoolID,
                    maxStudents: item.maxStudents || 0
                });
                await existingTeacher.save();
            }

            if (existingTeacher && Array.isArray(item.groups)) {
                for (const grp of item.groups) {
                    const groupName = grp.groupName || grp.class;
                    if (!groupName) continue;

                    let existingClass = await classModel.findOne({ class: groupName, school: schoolID });
                    if (!existingClass) {
                        existingClass = new classModel({
                            class: groupName,
                            school: schoolID,
                            teachers: [existingTeacher._id]
                        });
                        await existingClass.save();
                    } else {
                        await classModel.findByIdAndUpdate(existingClass._id, { $addToSet: { teachers: existingTeacher._id } });
                    }

                    await userModel.findByIdAndUpdate(existingTeacher._id, { $addToSet: { classList: existingClass._id } });
                }
            }

            processed.push(existingTeacher || item);
        }

        res.json({ message: "success", data: processed });
    } catch (error) {
        res.status(502).json({ message: error.message });
    }
}

module.exports = { addSchool, getSchool, updateSchool, deleteSchool, disableSchool, registerTeachers }