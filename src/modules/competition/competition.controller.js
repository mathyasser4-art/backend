const { broadcast } = require('../../realtime');
const { EVENT_PATTERN, isRelayChannel } = require('../../realtime/hub');
const { HOST_ROLES } = require('../../middleware/auth');
const { CompetitionError } = require('./errors');
const service = require('./competition.service');

/**
 * HTTP side of the competitions. Every answer has a `message`: "success", or a
 * sentence for the person using the site. `code` tells the page what to do.
 */
const answer =
  (action, status = 200) =>
  async (req, res) => {
    try {
      const data = await action(req);
      res.status(status).json({ message: 'success', ...data });
    } catch (error) {
      if (error instanceof CompetitionError) {
        return res.status(error.status).json({ message: error.message, code: error.code });
      }
      console.error(`[competition] ${req.method} ${req.path} failed:`, error);
      return res.status(502).json({ message: error.message });
    }
    return undefined;
  };

const body = (req) => req.body || {};
const idOf = (req) => req.params.competitionId;

/** A teacher adding a student sends the student's id; everybody else joins as themselves. */
const isSummoning = (req) => {
  const { studentId } = body(req);
  return (
    Boolean(studentId) &&
    String(studentId) !== String(req.userData._id) &&
    HOST_ROLES.includes(req.userData.role)
  );
};

const joinCompetition = answer(async (req) => {
  const result = isSummoning(req)
    ? await service.summon(idOf(req), req.userData, [body(req).studentId])
    : await service.join(idOf(req), req.userData);
  return {
    alreadyJoined: Boolean(result.alreadyJoined),
    competition: { _id: idOf(req), status: result.status },
  };
});

const MAX_RELAY_BYTES = 10 * 1024;

/**
 * Lets older app versions talk in the game rooms (Math Racer, Tanks) and the
 * live classroom. Current versions use the live connection directly.
 */
const relayGameEvent = answer(async (req) => {
  const { channelName, eventName, eventData } = body(req);
  if (typeof channelName !== 'string' || typeof eventName !== 'string') {
    throw new CompetitionError(400, 'channelName and eventName are required');
  }
  if (!isRelayChannel(channelName)) {
    throw new CompetitionError(403, 'Broadcasting on this channel is not allowed');
  }
  if (!EVENT_PATTERN.test(eventName) || eventName.startsWith('pusher')) {
    throw new CompetitionError(400, 'Invalid event name');
  }
  const data = eventData === undefined ? {} : eventData;
  if (Buffer.byteLength(JSON.stringify(data), 'utf8') > MAX_RELAY_BYTES) {
    throw new CompetitionError(413, 'Event payload is too large');
  }
  broadcast(channelName, eventName, data);
  return {};
});

module.exports = {
  // Host
  createCompetition: answer((req) => service.create(req.userData, body(req)), 201),
  getTeacherCompetitions: answer(async (req) => ({
    competitions: await service.listForHost(req.userData),
  })),
  startCompetition: answer(async (req) => ({
    competition: await service.start(idOf(req), req.userData),
  })),
  finishCompetition: answer((req) => service.finish(idOf(req), req.userData)),
  addTime: answer(async (req) => ({
    competition: await service.addTime(idOf(req), req.userData, body(req).seconds),
  })),
  summonStudents: answer((req) => service.summon(idOf(req), req.userData, body(req).studentIds)),
  removeParticipant: answer(async (req) => {
    await service.kick(idOf(req), req.userData, body(req).participantId || body(req).studentId);
    return { competition: await service.details(idOf(req), req.userData) };
  }),
  rematchCompetition: answer(
    async (req) => ({ competition: await service.rematch(idOf(req), req.userData) }),
    201,
  ),
  deleteCompetition: answer(async (req) => {
    await service.remove(idOf(req), req.userData);
    return {};
  }),

  // Players
  getOpenCompetitions: answer((req) => service.openForStudent(req.userData)),
  getMyResults: answer(async (req) => ({
    competitions: await service.historyOfStudent(req.userData),
  })),
  findByCode: answer(async (req) => ({ competition: await service.findByCode(req.params.code) })),
  joinCompetition,
  submitAnswers: answer((req) => service.submitAnswers(idOf(req), req.userData, body(req))),

  // Both
  getCompetitionDetails: answer(async (req) => ({
    competition: await service.details(idOf(req), req.userData),
  })),
  getCompetitionStatus: answer((req) => service.status(idOf(req), req.userData)),
  relayGameEvent,
};
