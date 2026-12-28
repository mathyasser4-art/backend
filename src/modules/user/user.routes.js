const router = require('express').Router();
const { generalAuth } = require('../../middleware/auth');
const { pinLimit, resetCodeLimit } = require('../../middleware/rateLimits');
const { getShopItems, buyItem, equipItem, tipStudent } = require('./controller/economy.controller');
const getUsers = require('./controller/getUsers.controller');
const { getReferralStatus, claimSharePass } = require('./controller/referral.controller');
const resendVerificationCode = require('./controller/resendVerificationCode.controller');
const {
  resetPasswordCode,
  checkresetPasswordCode,
  resetPassword,
} = require('./controller/resetPassword.controller');
const updateProfile = require('./controller/updateProfile.controller');
const userAuthorize = require('./controller/userAuthorize.controller');
const verificationEmail = require('./controller/verificationEmail.controller');
const vip = require('./controller/vipManager.controller');

// Account
router.get('/user/userAuthorize/:userToken', userAuthorize);
router.put('/user/updateProfile', generalAuth, updateProfile);
router.post('/user/resendVerificationCode', resendVerificationCode);
router.put('/user/verificationEmail', resetCodeLimit, verificationEmail);
router.post('/user/resetPasswordCode', resetPasswordCode);
router.put('/user/checkresetPasswordCode', resetCodeLimit, checkresetPasswordCode);
router.put('/user/resetPassword', resetPassword);
router.get('/user/get', getUsers);

// Coins and shop
router.get('/user/shop', getShopItems);
router.post('/user/buyItem', generalAuth, buyItem);
router.post('/user/equipItem', generalAuth, equipItem);
router.post('/user/tipStudent', generalAuth, tipStudent);

// Inviting others unlocks games and competitions
router.get('/user/referral/status', getReferralStatus);
router.post('/user/referral/claim-share-pass', claimSharePass);

// Account manager (/vip), protected by a PIN
const withPin = [pinLimit, vip.requirePin];
router.post('/user/vip/search', withPin, vip.vipSearch);
router.post('/user/vip/toggle-paid', withPin, vip.vipTogglePaid);
router.post('/user/vip/toggle-features-lock', withPin, vip.vipToggleFeaturesLock);
router.post('/user/vip/create', withPin, vip.vipCreate);
router.post('/user/vip/list-recent', withPin, vip.vipListRecent);
router.post('/user/vip/stats', withPin, vip.vipStats);

module.exports = router;
