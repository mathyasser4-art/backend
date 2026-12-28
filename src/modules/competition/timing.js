const { DEFAULT_TIMER_S, MAX_TIMER_S, MIN_TIMER_S } = require('./rules');

const startMsOf = (competition) =>
  competition && competition.startedAt ? new Date(competition.startedAt).getTime() : null;

const deadlineMsOf = (competition) => {
  const startMs = startMsOf(competition);
  return startMs && competition.timer ? startMs + competition.timer * 1000 : null;
};

/** What a browser needs to run its clock, whatever its own clock says. */
const clockOf = (competition, now = Date.now()) => {
  const deadlineMs = deadlineMsOf(competition);
  let remainingSeconds = competition.timer || DEFAULT_TIMER_S;
  if (competition.status === 'finished') {
    remainingSeconds = 0;
  } else if (competition.status === 'active' && deadlineMs) {
    const left = Math.ceil((deadlineMs - Math.max(now, startMsOf(competition))) / 1000);
    remainingSeconds = Math.max(0, left);
  }
  return {
    serverNow: now,
    remainingSeconds,
    deadline: deadlineMs ? new Date(deadlineMs) : null,
  };
};

/** Seconds from whatever a form sent. Values up to 15 were typed as minutes. */
const parseTimer = (value) => {
  let seconds = Math.round(Number(value)) || DEFAULT_TIMER_S;
  if (seconds > 0 && seconds <= 15) seconds *= 60;
  return Math.min(MAX_TIMER_S, Math.max(MIN_TIMER_S, seconds));
};

module.exports = { startMsOf, deadlineMsOf, clockOf, parseTimer };
