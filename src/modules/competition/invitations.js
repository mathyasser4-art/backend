const userModel = require('../../../DB/models/user.model');
const { live, sendToPusher } = require('../../realtime');
const { idOf, studentsOfHost } = require('../../services/roster.service');
const { LEGACY_ARENA_CHANNEL } = require('./channels');

/** Tells the host's students who are online that a competition is open. */
const announce = async (competition, host) => {
  const school =
    host.role === 'Teacher' && host.createdBy
      ? await userModel.findById(idOf(host.createdBy)).select('userName').lean()
      : null;
  const invitation = {
    competitionId: String(competition._id),
    title: competition.title,
    teacherName: host.userName,
    teacherId: String(host._id),
    schoolId: String(idOf(host.createdBy) || host._id),
    schoolName: school ? school.userName : host.userName,
  };

  const onlineStudents = live.onlineUserIds('Student');
  if (onlineStudents.length) {
    const mine = await studentsOfHost(host);
    const invited = await userModel.distinct('_id', {
      $and: [{ _id: { $in: onlineStudents } }, mine],
    });
    live.publishToUsers(invited, 'battle-created', invitation);
  }
  sendToPusher(LEGACY_ARENA_CHANNEL, 'battle-created', invitation);
};

/** Opens the competition on the screen of the given students. */
const callIn = (competition, studentIds) => {
  const competitionId = String(competition._id);
  live.publishToUsers(studentIds, 'force-join-student', {
    competitionId,
    title: competition.title,
  });
  studentIds.forEach((studentId) =>
    sendToPusher(LEGACY_ARENA_CHANNEL, 'force-join-student', {
      studentId: String(studentId),
      competitionId,
    }),
  );
};

module.exports = { announce, callIn };
