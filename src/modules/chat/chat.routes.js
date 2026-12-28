const router = require('express').Router();
const chatController = require('./chat.controller');
const { itAuth } = require('../../middleware/auth');

// Visitors who ask for help. The random session id in their browser is their key.
router.get('/chat/sync/:sessionId', chatController.syncChat);
router.post('/chat/send', chatController.sendMessage);

// The people who answer
router.get('/chat/admin/all', itAuth, chatController.getAllChats);
router.post('/chat/admin/reply', itAuth, chatController.replyToChat);
router.post('/chat/admin/read/:sessionId', itAuth, chatController.markAdminRead);

module.exports = router;
