const router = require('express').Router();
const { loginLimit } = require('../../middleware/rateLimits');
const login = require('./controller/login.controller');
const register = require('./controller/register.controller');

router.post('/auth/register', register);
router.post('/auth/login', loginLimit, login);

module.exports = router;
