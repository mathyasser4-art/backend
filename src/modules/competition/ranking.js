/**
 * Order of the players (the website's utils/competitionRanking.js mirrors it):
 *
 *  1. more correct answers
 *  2. finished earlier (players without a finish time come last)
 *  3. fewer wrong answers
 *  4. more questions answered
 *  5. reached the final score earlier
 *  6. joined the lobby earlier, so the order is never a coin flip
 */
const timeOf = (value, fallback) => (value ? new Date(value).getTime() : fallback);
const answeredBy = (player) =>
  Math.max(player.totalAnswered || 0, (player.answers && player.answers.length) || 0);

const comparePlayers = (a, b) => {
  const steps = [
    (b.score || 0) - (a.score || 0),
    timeOf(a.finishedAt, Number.MAX_SAFE_INTEGER) - timeOf(b.finishedAt, Number.MAX_SAFE_INTEGER),
    (a.wrongAnswers || 0) - (b.wrongAnswers || 0),
    answeredBy(b) - answeredBy(a),
    timeOf(a.scoredAt, Number.MAX_SAFE_INTEGER) - timeOf(b.scoredAt, Number.MAX_SAFE_INTEGER),
    timeOf(a.joinedAt, 0) - timeOf(b.joinedAt, 0),
  ];
  return steps.find((step) => step !== 0) || 0;
};

const rankPlayers = (players) =>
  (players || [])
    .map((player, index) => ({ player, index }))
    .sort((x, y) => comparePlayers(x.player, y.player) || x.index - y.index)
    .map((entry) => entry.player);

module.exports = { comparePlayers, rankPlayers };
