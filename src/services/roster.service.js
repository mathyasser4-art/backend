const mongoose = require('mongoose');
const classModel = require('../../DB/models/class.model');
const userModel = require('../../DB/models/user.model');

/** Who belongs to whom: which students a teacher or school has, and the other way round. */

const idOf = (value) => (value && value._id ? value._id : value) || null;
const uniqueIds = (values) => [...new Set(values.map(idOf).filter(Boolean).map(String))];

/** Filter for a teacher's students: assigned directly or through one of the teacher's classes. */
const getTeacherStudentQuery = async (teacherID, schoolID) => {
  const teacher = await userModel.findById(teacherID).select('classList');
  const classList = (teacher && teacher.classList) || [];
  const classes = await classModel
    .find({ $or: [{ teachers: teacherID }, { _id: { $in: classList } }] })
    .select('_id');
  const classIds = uniqueIds([...classList, ...classes]).map(
    (id) => new mongoose.Types.ObjectId(id),
  );
  const sameSchool = schoolID ? { createdBy: schoolID } : {};

  return {
    role: 'Student',
    $or: [
      { teacher: teacherID, ...sameSchool },
      { teacherList: teacherID, ...sameSchool },
      { class: { $in: classIds } },
      { classList: { $in: classIds } },
    ],
  };
};

/** Filter for the students of any account that can run a competition. */
const studentsOfHost = async (host) => {
  switch (host.role) {
    case 'Teacher':
      return getTeacherStudentQuery(host._id, idOf(host.createdBy));
    case 'School':
    case 'Grade':
      return { role: 'Student', createdBy: host._id };
    case 'IT':
      return { role: 'Student', createdBy: idOf(host.createdBy) || host._id };
    case 'Organization':
      return { role: 'Student', createdBy: { $in: uniqueIds(host.schoolsList || []) } };
    default:
      return { role: 'Student', _id: { $in: [] } };
  }
};

/** Ids of every account whose competitions a student is invited to. */
const hostsOfStudent = async (student) => {
  const classIds = uniqueIds([student.class, ...(student.classList || [])]);
  const schoolId = idOf(student.createdBy);

  const [classes, teachersByClass, schoolStaff] = await Promise.all([
    classIds.length ? classModel.find({ _id: { $in: classIds } }).select('teachers') : [],
    classIds.length
      ? userModel.find({ role: 'Teacher', classList: { $in: classIds } }).select('_id')
      : [],
    schoolId
      ? userModel
          .find({
            $or: [
              { role: 'IT', createdBy: schoolId },
              { role: 'Organization', schoolsList: schoolId },
            ],
          })
          .select('_id')
      : [],
  ]);

  return uniqueIds([
    student.teacher,
    ...(student.teacherList || []),
    ...classes.flatMap((item) => item.teachers || []),
    ...teachersByClass,
    schoolId,
    ...schoolStaff,
  ]);
};

module.exports = { getTeacherStudentQuery, studentsOfHost, hostsOfStudent, idOf };
