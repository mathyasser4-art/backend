const competitionModel = require('../../../DB/models/competition.model');
const { onCompetitionPresence } = require('../../realtime');
const { finalize, payCoins } = require('./finalize');
const { isPresent } = require('./presence');
const { HAND_IN_WAIT_MS } = require('./rules');
const { deadlineMsOf } = require('./timing');

/**
 * Ends competitions on time, whether or not the teacher's page is still open.
 *
 * Every running competition is watched. It ends
 *   - early, when every player has handed in (players who left without
 *     answering anything are not waited for);
 *   - shortly after the time is up: as soon as the last answers are in, at the
 *     latest HAND_IN_WAIT_MS after the deadline.
 */
const TICK_MS = 1000;
const SWEEP_MS = 30 * 1000;
/** Give the browsers a moment to send what was typed when the time ran out. */
const FIRST_LOOK_MS = 800;
/** After a long pause there may be many leftovers. They wait behind those of right now. */
const MAX_PER_TICK = 25;

const watched = new Map(); // competition id → { deadlineMs, changed, busy }
let timers = [];

const watch = (competitionId, deadlineMs) => {
  const id = String(competitionId);
  watched.set(id, { ...(watched.get(id) || {}), deadlineMs, changed: true });
};
const unwatch = (competitionId) => watched.delete(String(competitionId));

/** Somebody handed in, left or was removed: maybe nobody is left to wait for. */
const somethingChanged = (competitionId) => {
  const entry = watched.get(String(competitionId));
  if (entry) entry.changed = true;
};

/** 'over' when it has ended, 'done' when nobody is still playing, else 'playing'. */
const stateOf = async (competitionId) => {
  const competition = await competitionModel
    .findById(competitionId)
    .select(
      'status endedAt participants.student participants.finishedAt participants.totalAnswered',
    )
    .lean();
  if (!competition || competition.status !== 'active') return 'over';
  if (competition.endedAt) return 'done';

  const isPlaying = (player) =>
    !player.finishedAt && (player.totalAnswered > 0 || isPresent(competitionId, player.student));
  const { participants } = competition;
  if (participants.length === 0) return 'done';
  const someoneHandedIn = participants.some((player) => player.finishedAt);
  return someoneHandedIn && !participants.some(isPlaying) ? 'done' : 'playing';
};

const check = async (id, entry) => {
  const now = Date.now();
  if (now >= entry.deadlineMs + HAND_IN_WAIT_MS) {
    await finalize(id);
    return unwatch(id);
  }
  entry.changed = false;
  const state = await stateOf(id);
  if (state === 'done') await finalize(id);
  if (state !== 'playing') unwatch(id);
  return undefined;
};

const tick = () => {
  const now = Date.now();
  const due = [...watched]
    .filter(([, { busy, changed, deadlineMs }]) => {
      const isTimeUp = now >= deadlineMs + FIRST_LOOK_MS;
      return !busy && (changed || isTimeUp);
    })
    .sort(([, a], [, b]) => b.deadlineMs - a.deadlineMs)
    .slice(0, MAX_PER_TICK);
  return Promise.all(
    due.map(async ([id, entry]) => {
      entry.busy = true;
      try {
        await check(id, entry);
      } catch (error) {
        console.error(`[competition] could not end ${id}:`, error.message);
      } finally {
        entry.busy = false;
      }
    }),
  );
};

/** Finds competitions this process does not know of yet, for example after a restart. */
const sweep = async () => {
  const running = await competitionModel
    .find({ status: 'active' })
    .select('startedAt timer')
    .lean();
  running.forEach((competition) => {
    if (!watched.has(String(competition._id))) {
      watch(competition._id, deadlineMsOf(competition) || 0);
    }
  });
  const unpaid = await competitionModel.find({ coinsPaid: false }).select('_id').lean();
  await Promise.all(unpaid.map(({ _id }) => payCoins(_id)));
};

const runSweep = () =>
  sweep().catch((error) => console.error('[competition] sweep failed:', error.message));

/** Still marked as running although its time is long over (the server was down). */
const isOverdue = (competition) => {
  const deadlineMs = competition.status === 'active' ? deadlineMsOf(competition) : null;
  return Boolean(deadlineMs) && Date.now() > deadlineMs + HAND_IN_WAIT_MS + 2 * TICK_MS;
};

const start = () => {
  stop();
  runSweep();
  timers = [setInterval(tick, TICK_MS), setInterval(runSweep, SWEEP_MS)];
  timers.forEach((timer) => timer.unref());
};
function stop() {
  timers.forEach(clearInterval);
  timers = [];
}

// A player who never answered and closes the page is not waited for
onCompetitionPresence(({ competitionId, online }) => {
  if (!online) somethingChanged(competitionId);
});

module.exports = { isOverdue, somethingChanged, start, stop, unwatch, watch };
