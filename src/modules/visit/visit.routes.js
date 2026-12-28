const router = require('express').Router();
const { heartbeat, liveStats, historicalStats } = require('./visit.controller');
const { generalAuth } = require('../../middleware/auth');

router.post('/heartbeat', heartbeat);
router.get('/live-stats', generalAuth, liveStats);
router.get('/historical-stats', generalAuth, historicalStats);

module.exports = router;
