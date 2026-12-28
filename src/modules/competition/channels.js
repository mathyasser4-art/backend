/**
 *  competition-<id>        everyone in it: start, more time, kicked, finished, rematch
 *  competition-<id>-host   only the host: who joined, live scores, who is online
 */
module.exports = {
  mainChannel: (competitionId) => `competition-${competitionId}`,
  hostChannel: (competitionId) => `competition-${competitionId}-host`,
  /** Only older apps: they listen here and pick out what is for them. */
  LEGACY_ARENA_CHANNEL: 'global-battle-arena',
};
