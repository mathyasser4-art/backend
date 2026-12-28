const router = require('express').Router();
const controller = require('./competitionEvent.controller');
const { generalAuth } = require('../../middleware/auth');

router.post('/competition-event/create', generalAuth, controller.createCompetitionEvent);
router.get('/competition-event/list', generalAuth, controller.getSchoolCompetitionEvents);
router.post(
  '/competition-event/:eventId/register',
  generalAuth,
  controller.registerStudentsForEvent,
);
router.put('/competition-event/:eventId', generalAuth, controller.updateCompetitionEvent);
router.delete('/competition-event/:eventId', generalAuth, controller.deleteCompetitionEvent);

module.exports = router;
