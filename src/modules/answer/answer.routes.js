const answerRouter = require('express').Router();
const {
  checkAssinmentAnswer,
  getAssignmentAnswer,
  getResult,
  getStudentOwnReport,
  getAllAttempts,
  resetGlitchAttempt,
} = require('./controller/answer.controller');
const upload = require('../../middleware/handleMulter');
const { studentAuth, teacherAuth } = require('../../middleware/auth');

answerRouter.post(
  '/answer/checkAnswer/:questionID/:assignmentID',
  studentAuth,
  upload.single('image'),
  checkAssinmentAnswer,
);
answerRouter.get('/answer/getAnswer/:studentID/:assignmentID', teacherAuth, getAssignmentAnswer);
answerRouter.get('/answer/getMyReport/:assignmentID', studentAuth, getStudentOwnReport);
answerRouter.get('/answer/getResult/:assignmentID', studentAuth, getResult);
answerRouter.get('/answer/getAllAttempts/:assignmentID', studentAuth, getAllAttempts);
answerRouter.post('/answer/resetGlitchAttempt/:assignmentID', studentAuth, resetGlitchAttempt);

module.exports = answerRouter;
