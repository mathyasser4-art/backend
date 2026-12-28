const router = require('express').Router();
const controller = require('./competition.controller');
const { hostAuth, playerAuth } = require('../../middleware/auth');

// Fixed paths come before the ones with an id
router.post('/competition/mathracer/trigger', controller.relayGameEvent);
router.get('/competition/teacher-list', hostAuth, controller.getTeacherCompetitions);
router.post('/competition/create', hostAuth, controller.createCompetition);
router.get('/competition/open', playerAuth, controller.getOpenCompetitions);
router.get('/competition/my-results', playerAuth, controller.getMyResults);
router.get('/competition/code/:code', playerAuth, controller.findByCode);

// Host
router.post('/competition/:competitionId/start', hostAuth, controller.startCompetition);
router.post('/competition/:competitionId/finish', hostAuth, controller.finishCompetition);
router.post('/competition/:competitionId/add-time', hostAuth, controller.addTime);
router.post('/competition/:competitionId/summon', hostAuth, controller.summonStudents);
router.post(
  '/competition/:competitionId/remove-participant',
  hostAuth,
  controller.removeParticipant,
);
router.post('/competition/:competitionId/rematch', hostAuth, controller.rematchCompetition);
router.delete('/competition/:competitionId', hostAuth, controller.deleteCompetition);

// Players
router.post('/competition/:competitionId/join', playerAuth, controller.joinCompetition);
router.post('/competition/:competitionId/score', playerAuth, controller.submitAnswers);

// Both
router.get('/competition/:competitionId/details', playerAuth, controller.getCompetitionDetails);
router.get('/competition/:competitionId/status', playerAuth, controller.getCompetitionStatus);

module.exports = router;
