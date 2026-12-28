const competitionModel = require('../../../DB/models/competition.model');
const userModel = require('../../../DB/models/user.model');
const { broadcast } = require('../../realtime');
const { mainChannel } = require('./channels');
const { forgetAnswerKey } = require('./questions');
const { rankPlayers } = require('./ranking');
const { HAND_IN_WAIT_MS, PODIUM_COINS } = require('./rules');
const { deadlineMsOf } = require('./timing');

/**
 * Ends a competition. Safe to call from anywhere, any number of times: the
 * teacher's button, the clock and "everybody is done" may all fire together.
 *
 *  1. `endedAt` is set. From this moment every answer, join and kick is refused,
 *     so the numbers below can't change any more.
 *  2. Ranks and coins are worked out and saved together with the status
 *     "finished", in one write. Nobody can ever see half-ready results.
 *  3. The coins are paid out, once.
 *
 * If the server stops between two steps, the scheduler picks the competition up
 * again and continues where it was.
 */

/** The end is now, or, if nobody noticed for a while, when the time was up. */
const close = (competitionId) => {
  const timeUp = { $add: ['$startedAt', { $multiply: ['$timer', 1000] }, HAND_IN_WAIT_MS] };
  return competitionModel.updateOne(
    { _id: competitionId, status: { $ne: 'finished' }, endedAt: null },
    [{ $set: { endedAt: { $min: [new Date(), timeUp] } } }],
  );
};

const results = (competition) => {
  const deadlineMs = deadlineMsOf(competition);
  const endMs = competition.endedAt.getTime();
  // Players who never handed in get the end of the competition as their time
  const lastMoment = new Date(deadlineMs ? Math.min(endMs, deadlineMs) : endMs);
  const players = competition.participants.map((player, index) => ({
    ...player,
    index,
    finishedAt:
      player.finishedAt && player.finishedAt < lastMoment ? player.finishedAt : lastMoment,
  }));

  return rankPlayers(players).map((player, place) => ({
    index: player.index,
    finishedAt: player.finishedAt,
    finalRank: place + 1,
    coinsAwarded: (player.score > 0 && PODIUM_COINS[place]) || 0,
  }));
};

const settle = async (competitionId) => {
  const competition = await competitionModel
    .findOne({ _id: competitionId, status: { $ne: 'finished' }, endedAt: { $ne: null } })
    .select('status startedAt endedAt timer participants')
    .lean();
  if (!competition) return false;

  const update = { status: 'finished', coinsPaid: false };
  results(competition).forEach(({ index, ...result }) => {
    Object.entries(result).forEach(([field, value]) => {
      update[`participants.${index}.${field}`] = value;
    });
  });
  const saved = await competitionModel.updateOne(
    { _id: competitionId, status: competition.status, endedAt: competition.endedAt },
    { $set: update, $unset: { code: 1 } },
  );
  return saved.modifiedCount === 1;
};

const payCoins = async (competitionId) => {
  const competition = await competitionModel
    .findOneAndUpdate({ _id: competitionId, coinsPaid: false }, { $set: { coinsPaid: true } })
    .select('participants.student participants.coinsAwarded')
    .lean();
  if (!competition) return;
  const payments = competition.participants
    .filter((player) => player.student && player.coinsAwarded > 0)
    .map((player) => ({
      updateOne: {
        filter: { _id: player.student },
        update: { $inc: { coins: player.coinsAwarded } },
      },
    }));
  if (payments.length) await userModel.bulkWrite(payments);
};

/** @returns {Promise<boolean>} true for the one call that really ended it */
const finalize = async (competitionId) => {
  await close(competitionId);
  const isSettled = await settle(competitionId);
  if (!isSettled) return false;

  forgetAnswerKey(competitionId);
  broadcast(mainChannel(competitionId), 'competition-finished', {
    competitionId: String(competitionId),
    status: 'finished',
  });
  await payCoins(competitionId);
  return true;
};

module.exports = { finalize, payCoins };
