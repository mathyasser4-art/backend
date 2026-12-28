const mongoose = require('mongoose');
const competitionModel = require('../../DB/models/competition.model');
const { isAllowedOrigin } = require('../config/origins');
const { findUserByToken } = require('../middleware/auth');
const { createHub } = require('./hub');
const { sendToPusher } = require('./pusherBridge');

const COMPETITION_CHANNEL = /^competition-([a-f0-9]{24})(-host)?$/;

const presenceListeners = new Set();

const live = createHub({
  isAllowedOrigin,

  async identify(token) {
    const user = await findUserByToken(token);
    if (!user || !user.verify || user.disable) return null;
    return { id: String(user._id), name: user.userName, role: user.role };
  },

  /** Competition news is for logged-in users; the live scores only for the host. */
  async mayFollow(user, channel) {
    const match = COMPETITION_CHANNEL.exec(channel);
    if (!match || !user) return false;
    if (!match[2]) return true;
    if (!mongoose.isValidObjectId(match[1])) return false;
    return Boolean(await competitionModel.exists({ _id: match[1], createdBy: user.id }));
  },

  onPresence(change) {
    const match = COMPETITION_CHANNEL.exec(change.channel);
    if (!match || match[2]) return;
    presenceListeners.forEach((listener) =>
      listener({ competitionId: match[1], userId: change.userId, online: change.online }),
    );
  },
});

/** Sends an event to everyone following a channel, on the new and the old connection. */
const broadcast = (channel, event, data) => {
  live.publish(channel, event, data);
  sendToPusher(channel, event, data);
};

/** Called when a player opens or leaves the page of a competition. */
const onCompetitionPresence = (listener) => presenceListeners.add(listener);

module.exports = { live, broadcast, sendToPusher, onCompetitionPresence };
