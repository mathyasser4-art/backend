/**
 * The numbers behind a live competition. All times are SERVER times.
 *
 *   startedAt            the questions appear (a 3-2-1 countdown runs before it)
 *   deadline             startedAt + timer
 *   deadline + 1s … 6s   the results are calculated: as soon as every player who
 *                        is still there has handed in, at the latest after 6s
 */
module.exports = {
  COUNTDOWN_MS: 3 * 1000,
  /** A tablet whose clock is a little ahead may send its first answer early. */
  EARLY_START_TOLERANCE_MS: 1500,
  /** Time for the last answers to arrive over a slow connection. */
  HAND_IN_WAIT_MS: 6 * 1000,
  /** A finish time sent by the browser may not be older than this. */
  FINISH_BACKDATE_LIMIT_MS: 20 * 1000,
  /** Someone who neither has the page open nor asked for news for this long has left. */
  PRESENCE_TIMEOUT_MS: 20 * 1000,

  MIN_TIMER_S: 60,
  MAX_TIMER_S: 2 * 60 * 60,
  DEFAULT_TIMER_S: 5 * 60,
  MAX_EXTRA_TIME_S: 10 * 60,

  MAX_TITLE_LENGTH: 120,
  MAX_QUESTIONS: 200,
  MAX_PLAYERS: 500,
  MAX_ANSWER_LENGTH: 500,

  /** Lobbies older than this are no longer offered to students. */
  LOBBY_OPEN_MS: 24 * 60 * 60 * 1000,

  /** Coins for places 1, 2 and 3 (only for players who scored). */
  PODIUM_COINS: [50, 30, 10],
  /** Coins for the teacher, once per competition that really starts. */
  HOST_COINS: 200,
  HOST_REWARDS_PER_DAY: 10,
};
