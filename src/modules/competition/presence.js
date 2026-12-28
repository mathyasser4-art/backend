const { live, onCompetitionPresence } = require('../../realtime');
const { hostChannel, mainChannel } = require('./channels');
const { PRESENCE_TIMEOUT_MS } = require('./rules');

/**
 * Is a player still there? Yes when the competition page is open over the live
 * connection, or when it asked for news a moment ago (older apps, or schools
 * whose network blocks live connections).
 */
const lastSeen = new Map(); // "competition:user" → time

const keyOf = (competitionId, userId) => `${competitionId}:${userId}`;

const markSeen = (competitionId, userId) => {
  if (userId) lastSeen.set(keyOf(competitionId, userId), Date.now());
};

const isPresent = (competitionId, userId) => {
  if (!userId) return false;
  if (live.isUserIn(mainChannel(competitionId), userId)) return true;
  const seenAt = lastSeen.get(keyOf(competitionId, userId));
  return Boolean(seenAt) && Date.now() - seenAt < PRESENCE_TIMEOUT_MS;
};

setInterval(() => {
  const tooOld = Date.now() - PRESENCE_TIMEOUT_MS;
  lastSeen.forEach((seenAt, key) => {
    if (seenAt < tooOld) lastSeen.delete(key);
  });
}, 60 * 1000).unref();

// The host sees at once who has the page open
onCompetitionPresence(({ competitionId, userId, online }) =>
  live.publish(hostChannel(competitionId), 'presence', { studentId: userId, online }),
);

module.exports = { isPresent, markSeen };
