const crypto = require('crypto');
const mongoose = require('mongoose');
const competitionModel = require('../../../DB/models/competition.model');
const userModel = require('../../../DB/models/user.model');
const { broadcast } = require('../../realtime');
const { hostsOfStudent, studentsOfHost } = require('../../services/roster.service');
const { hostChannel, mainChannel } = require('./channels');
const { CompetitionError, notFound, notHost } = require('./errors');
const { finalize } = require('./finalize');
const { isAnswerCorrect, isGradable } = require('./grading');
const { announce, callIn } = require('./invitations');
const { isPresent, markSeen } = require('./presence');
const { forHost, forPlayer, playerId } = require('./presenter');
const { aliasOf, answerKeyOf, forgetAnswerKey, loadFromBank, questionsOf } = require('./questions');
const rules = require('./rules');
const scheduler = require('./scheduler');
const { clockOf, deadlineMsOf, parseTimer, startMsOf } = require('./timing');

const isId = (value) => Boolean(value) && mongoose.isValidObjectId(String(value));
const sameId = (a, b) => String(a) === String(b);
const uniqueIds = (values) => [...new Set((values || []).map(String))].filter(isId);

const requireId = (competitionId) => {
  if (!isId(competitionId)) throw notFound();
};

/** Loads the given fields and makes sure the person asking is the host. */
const loadAsHost = async (competitionId, host, action, fields) => {
  requireId(competitionId);
  const competition = await competitionModel
    .findById(competitionId)
    .select(`createdBy status endedAt ${fields}`)
    .lean();
  if (!competition) throw notFound();
  if (!sameId(competition.createdBy, host._id)) throw notHost(action);
  return competition;
};

// ── Creating ────────────────────────────────────────────────────────────────

const cleanTitle = (title) =>
  String(title === undefined || title === null ? '' : title)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, rules.MAX_TITLE_LENGTH);

/** Six digits that no other open competition uses. */
const newCode = async () => {
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = String(crypto.randomInt(100000, 1000000));
    if (!(await competitionModel.exists({ code }))) return code;
  }
  throw new CompetitionError(503, 'Could not open a competition right now. Please try again.');
};

const isDuplicateCode = (error) => error && error.code === 11000;

const openLobby = async (host, { title, timer, questions, settings }) => {
  for (let attempt = 0; ; attempt++) {
    try {
      return await competitionModel.create({
        title,
        timer,
        questions,
        settings,
        questionsCount: questions.length,
        code: await newCode(),
        createdBy: host._id,
      });
    } catch (error) {
      // Two teachers drew the same number at the same moment
      if (!isDuplicateCode(error) || attempt >= 3) throw error;
    }
  }
};

const create = async (host, body) => {
  const title = cleanTitle(body.title);
  if (!title) throw new CompetitionError(400, 'Competition title is required');

  const wanted = uniqueIds(Array.isArray(body.questions) ? body.questions : []);
  if (wanted.length === 0) {
    throw new CompetitionError(400, 'You must add at least one question to the competition');
  }
  if (wanted.length > rules.MAX_QUESTIONS) {
    throw new CompetitionError(
      400,
      `A competition can have at most ${rules.MAX_QUESTIONS} questions`,
    );
  }
  // A deleted question, or one without a stored answer, can't be won by anybody
  const usable = (await loadFromBank(wanted)).filter(isGradable);
  if (usable.length === 0) {
    throw new CompetitionError(400, 'None of these questions has a correct answer saved');
  }

  const competition = await openLobby(host, {
    title,
    timer: parseTimer(body.timer),
    questions: usable.map((question) => question._id),
    settings: {
      shuffleQuestions: body.shuffleQuestions === true,
      showAnswers: body.showAnswers !== false,
    },
  });
  await announce(competition, host);
  return { competition, skippedQuestions: wanted.length - usable.length };
};

/** The same questions again, in a new lobby. Everyone still on the old page is told. */
const rematch = async (competitionId, host) => {
  const previous = await loadAsHost(
    competitionId,
    host,
    'start a rematch',
    'title timer questions settings',
  );
  if (previous.status !== 'finished') {
    throw new CompetitionError(400, 'You can start a rematch after the competition has ended');
  }
  const round = /\s\((\d+)\)$/.exec(previous.title);
  const title = `${previous.title.replace(/\s\(\d+\)$/, '')} (${round ? Number(round[1]) + 1 : 2})`;

  const { competition } = await create(host, {
    title,
    timer: previous.timer,
    questions: previous.questions,
    shuffleQuestions: previous.settings && previous.settings.shuffleQuestions,
    showAnswers: !previous.settings || previous.settings.showAnswers,
  });
  broadcast(mainChannel(competitionId), 'rematch', {
    competitionId: String(competition._id),
    title: competition.title,
  });
  return competition;
};

/** Cancels a lobby, or removes an old competition from the host's list. */
const remove = async (competitionId, host) => {
  const competition = await loadAsHost(competitionId, host, 'delete this competition', '');
  if (competition.status === 'active') {
    throw new CompetitionError(400, 'End the competition before deleting it');
  }
  const deleted = await competitionModel.deleteOne({
    _id: competitionId,
    status: { $ne: 'active' },
  });
  if (!deleted.deletedCount) {
    throw new CompetitionError(400, 'End the competition before deleting it');
  }
  if (competition.status === 'lobby') {
    broadcast(mainChannel(competitionId), 'competition-cancelled', {
      competitionId: String(competitionId),
    });
  }
};

// ── Reading ─────────────────────────────────────────────────────────────────

/** Runs the query, and once more if the competition should have ended long ago. */
const loadFresh = async (competitionId, query) => {
  requireId(competitionId);
  const competition = await query();
  if (!competition) throw notFound();
  if (!scheduler.isOverdue(competition)) return competition;
  await finalize(competitionId);
  scheduler.unwatch(competitionId);
  return query();
};

const details = async (competitionId, viewer) => {
  const competition = await loadFresh(competitionId, () =>
    competitionModel
      .findById(competitionId)
      .populate('participants.student', 'userName email')
      .populate('createdBy', 'userName')
      .lean(),
  );

  const questions = await questionsOf(competitionId);
  const isHost = Boolean(viewer) && sameId(competition.createdBy?._id, viewer._id);
  if (isHost) {
    return forHost(competition, questions, {
      isPresent: (userId) => isPresent(competitionId, userId),
    });
  }
  if (viewer) markSeen(competitionId, viewer._id);
  return forPlayer(competition, questions, viewer && viewer._id);
};

/** The few facts a page needs to know whether it missed something. */
const status = async (competitionId, viewer) => {
  const competition = await loadFresh(competitionId, () =>
    competitionModel
      .findById(competitionId)
      .select(
        'status startedAt endedAt timer questionsCount removedStudents participants.student participants.finishedAt',
      )
      .lean(),
  );

  const me = viewer && competition.participants.find((player) => sameId(player.student, viewer._id));
  if (me) markSeen(competitionId, viewer._id);
  return {
    status: competition.status,
    startedAt: competition.startedAt || null,
    endedAt: competition.status === 'finished' ? competition.endedAt || null : null,
    timer: competition.timer,
    questionsCount: competition.questionsCount || 0,
    participantsCount: competition.participants.length,
    finishedCount: competition.participants.filter((player) => player.finishedAt).length,
    isParticipant: viewer ? Boolean(me) : null,
    isRemoved: viewer
      ? (competition.removedStudents || []).some((id) => sameId(id, viewer._id))
      : null,
    myFinishedAt: me ? me.finishedAt || null : null,
    ...clockOf(competition),
  };
};

/** The host's own competitions, newest first, without the heavy parts. */
const listForHost = async (host) => {
  const competitions = await competitionModel
    .find({ createdBy: host._id })
    .select(
      'title status timer code createdAt startedAt endedAt questionsCount questions participants._id participants.score participants.finalRank participants.student',
    )
    .populate('participants.student', 'userName')
    .sort({ _id: -1 })
    .limit(200)
    .lean();
  return competitions.map(({ questions, ...competition }) => {
    const winner = competition.participants.find(
      (player) => player.finalRank === 1 && player.score > 0,
    );
    return {
      ...competition,
      questionsCount: competition.questionsCount || (questions || []).length,
      participantsCount: competition.participants.length,
      winnerName: winner && winner.student ? winner.student.userName : null,
      participants: competition.participants.map(({ _id }) => ({ _id })),
    };
  });
};

const summaryForStudent = (competition) => ({
  _id: competition._id,
  title: competition.title,
  status: competition.status,
  hostName: competition.createdBy ? competition.createdBy.userName : '',
  timer: competition.timer,
  questionsCount: competition.questionsCount || (competition.questions || []).length,
  participantsCount: competition.participants.length,
});

const SUMMARY_FIELDS =
  'title status timer createdAt startedAt endedAt questionsCount questions createdBy removedStudents participants.student';

/** What a student can join right now, and a running competition to go back to. */
const openForStudent = async (student) => {
  const [hostIds, mine] = await Promise.all([
    hostsOfStudent(student),
    competitionModel
      .find({ status: 'active', endedAt: null, 'participants.student': student._id })
      .select(`${SUMMARY_FIELDS} participants.finishedAt`)
      .populate('createdBy', 'userName')
      .sort({ _id: -1 })
      .limit(5)
      .lean(),
  ]);
  const lobbies = await competitionModel
    .find({
      status: 'lobby',
      endedAt: null,
      createdAt: { $gt: new Date(Date.now() - rules.LOBBY_OPEN_MS) },
      removedStudents: { $ne: student._id },
      $or: [{ createdBy: { $in: hostIds } }, { 'participants.student': student._id }],
    })
    .select(SUMMARY_FIELDS)
    .populate('createdBy', 'userName')
    .sort({ _id: -1 })
    .limit(10)
    .lean();

  const now = Date.now();
  const isPlayer = (competition) =>
    competition.participants.some((player) => sameId(player.student, student._id));
  return {
    lobbies: lobbies.map((competition) => ({
      ...summaryForStudent(competition),
      joined: isPlayer(competition),
    })),
    running: mine
      .filter((competition) => deadlineMsOf(competition) > now)
      .map((competition) => ({
        ...summaryForStudent(competition),
        joined: true,
        handedIn: competition.participants.some(
          (player) => sameId(player.student, student._id) && player.finishedAt,
        ),
      })),
  };
};

/** The competitions a student has played, with place, score and coins. */
const historyOfStudent = async (student) => {
  const played = await competitionModel
    .find({ status: 'finished', 'participants.student': student._id })
    .select(
      'title status timer endedAt startedAt questionsCount questions createdBy participants.student participants.score participants.finalRank participants.finishedAt participants.coinsAwarded',
    )
    .populate('createdBy', 'userName')
    .sort({ _id: -1 })
    .limit(30)
    .lean();
  return played.map((competition) => {
    const me = competition.participants.find((player) => sameId(player.student, student._id));
    return {
      ...summaryForStudent(competition),
      endedAt: competition.endedAt,
      startedAt: competition.startedAt,
      rank: me.finalRank || null,
      score: me.score || 0,
      finishedAt: me.finishedAt || null,
      coinsAwarded: me.coinsAwarded || 0,
    };
  });
};

const findByCode = async (code) => {
  const digits = String(code || '').replace(/\D/g, '');
  const competition =
    digits.length === 6
      ? await competitionModel
          .findOne({ code: digits })
          .select('title status createdBy')
          .populate('createdBy', 'userName')
          .lean()
      : null;
  if (!competition) {
    throw new CompetitionError(404, 'No open competition has this code', 'NOT_FOUND');
  }
  return {
    _id: competition._id,
    title: competition.title,
    status: competition.status,
    hostName: competition.createdBy ? competition.createdBy.userName : '',
  };
};

// ── Players coming and going ────────────────────────────────────────────────

const newPlayer = (studentId) => ({ student: studentId, joinedAt: new Date() });

const cannotJoin = (competitionStatus) =>
  competitionStatus === 'finished'
    ? new CompetitionError(400, 'This competition has already ended.', 'FINISHED')
    : new CompetitionError(
        400,
        'This competition has already started. You can no longer join it.',
        'STARTED',
      );

const join = async (competitionId, user) => {
  requireId(competitionId);
  const fields = 'status createdBy removedStudents participants.student';
  const competition = await competitionModel.findById(competitionId).select(fields).lean();
  if (!competition) throw notFound();
  if (sameId(competition.createdBy, user._id)) {
    throw new CompetitionError(
      403,
      'You are the host of this competition. Open it from your teacher dashboard to run it.',
      'HOST',
    );
  }

  const isIn = (item) => item.participants.some((player) => sameId(player.student, user._id));
  markSeen(competitionId, user._id);
  // Coming back after a refresh is always allowed, also once it is running
  if (isIn(competition)) return { status: competition.status, alreadyJoined: true };

  if ((competition.removedStudents || []).some((id) => sameId(id, user._id))) {
    throw new CompetitionError(
      403,
      'You were removed from this competition by the host teacher.',
      'REMOVED',
    );
  }
  if (competition.status !== 'lobby') throw cannotJoin(competition.status);
  if (competition.participants.length >= rules.MAX_PLAYERS) {
    throw new CompetitionError(400, 'This competition is full.', 'FULL');
  }

  // One conditional write: nobody is added twice and nobody is lost when a
  // whole class joins in the same second
  const added = await competitionModel.updateOne(
    {
      _id: competitionId,
      status: 'lobby',
      endedAt: null,
      'participants.student': { $ne: user._id },
      removedStudents: { $ne: user._id },
    },
    { $push: { participants: newPlayer(user._id) } },
  );
  if (!added.modifiedCount) {
    const latest = await competitionModel.findById(competitionId).select(fields).lean();
    if (!latest) throw notFound();
    if (isIn(latest)) return { status: latest.status, alreadyJoined: true };
    throw cannotJoin(latest.status);
  }

  broadcast(hostChannel(competitionId), 'student-joined', {
    studentId: String(user._id),
    userName: user.userName,
  });
  return { status: 'lobby', alreadyJoined: false };
};

/**
 * The host brings students in. Also possible while the competition is running,
 * for the child whose tablet would not load in time.
 */
const summon = async (competitionId, host, studentIds) => {
  const competition = await loadAsHost(
    competitionId,
    host,
    'add students to this competition',
    'title startedAt timer',
  );
  const deadlineMs = deadlineMsOf(competition);
  const isOver =
    competition.status === 'finished' ||
    competition.endedAt ||
    (competition.status === 'active' && deadlineMs && Date.now() >= deadlineMs);
  if (isOver) throw new CompetitionError(400, 'This competition has already ended.', 'FINISHED');

  const ids = uniqueIds(studentIds).slice(0, rules.MAX_PLAYERS);
  const mine = await studentsOfHost(host);
  const students = await userModel
    .find({ $and: [{ _id: { $in: ids } }, mine] })
    .select('userName email')
    .lean();
  if (students.length === 0) {
    throw new CompetitionError(404, 'Student not found', 'NOT_FOUND');
  }

  const result = await competitionModel.bulkWrite(
    students.map((student) => ({
      updateOne: {
        filter: {
          _id: competitionId,
          status: { $in: ['lobby', 'active'] },
          endedAt: null,
          'participants.student': { $ne: student._id },
        },
        update: {
          $push: { participants: newPlayer(student._id) },
          $pull: { removedStudents: student._id },
        },
      },
    })),
  );

  students.forEach((student) =>
    broadcast(hostChannel(competitionId), 'student-joined', {
      studentId: String(student._id),
      userName: student.userName,
    }),
  );
  callIn(
    competition,
    students.map((student) => student._id),
  );
  return { status: competition.status, students, added: result.modifiedCount };
};

const kick = async (competitionId, host, targetId) => {
  const competition = await loadAsHost(
    competitionId,
    host,
    'remove participants',
    'participants._id participants.student participants.guestId',
  );
  if (competition.status === 'finished' || competition.endedAt) {
    throw new CompetitionError(
      400,
      'The competition has ended - results are final and can no longer be changed',
    );
  }
  // The page may send the student's id or the id of the entry
  const target = competition.participants.find(
    (player) => sameId(player._id, targetId) || playerId(player) === String(targetId),
  );
  if (!target) throw new CompetitionError(404, 'This student is not in the competition');

  const update = { $pull: { participants: { _id: target._id } } };
  // Remembered, so the student can't simply come back in
  if (target.student) update.$addToSet = { removedStudents: target.student };
  await competitionModel.updateOne({ _id: competitionId, endedAt: null }, update);

  broadcast(mainChannel(competitionId), 'student-kicked', {
    studentId: playerId(target),
    participantId: String(target._id),
  });
  scheduler.somethingChanged(competitionId);
};

// ── Running ─────────────────────────────────────────────────────────────────

/** Coins for the teacher: once per competition, for a limited number per day. */
const rewardHost = async (competitionId, host) => {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const rewardedToday = await competitionModel.countDocuments({
    createdBy: host._id,
    hostRewardedAt: { $gt: since },
  });
  if (rewardedToday >= rules.HOST_REWARDS_PER_DAY) return;
  const marked = await competitionModel.updateOne(
    { _id: competitionId, hostRewardedAt: null },
    { $set: { hostRewardedAt: new Date() } },
  );
  if (marked.modifiedCount) {
    await userModel.updateOne({ _id: host._id }, { $inc: { coins: rules.HOST_COINS } });
  }
};

const start = async (competitionId, host) => {
  const lobby = await loadAsHost(
    competitionId,
    host,
    'start this competition',
    'questions participants.student',
  );
  if (lobby.status !== 'lobby' || lobby.endedAt) {
    throw new CompetitionError(400, 'Competition is already started or finished');
  }
  if (lobby.participants.length === 0) {
    throw new CompetitionError(
      400,
      'No students have joined yet. Wait for at least one student before starting.',
    );
  }
  const questions = (await loadFromBank(lobby.questions || [])).filter(isGradable);
  if (questions.length === 0) throw new CompetitionError(400, 'This competition has no questions');

  const now = Date.now();
  // Conditional, so a double click starts it only once
  const competition = await competitionModel
    .findOneAndUpdate(
      { _id: competitionId, createdBy: host._id, status: 'lobby', endedAt: null },
      {
        $set: {
          status: 'active',
          startedAt: new Date(now + rules.COUNTDOWN_MS),
          snapshot: questions,
          questionsCount: questions.length,
        },
      },
      { new: true },
    )
    .select('title status startedAt timer questionsCount')
    .lean();
  if (!competition) throw new CompetitionError(400, 'Competition is already started or finished');

  forgetAnswerKey(competitionId);
  scheduler.watch(competitionId, deadlineMsOf(competition));
  broadcast(mainChannel(competitionId), 'start-competition', {
    startedAt: competition.startedAt,
    timer: competition.timer,
    remainingSeconds: competition.timer,
    serverNow: now,
    questionsCount: competition.questionsCount,
  });
  rewardHost(competitionId, host).catch((error) =>
    console.error('[competition] host reward failed:', error.message),
  );
  return { ...competition, ...clockOf(competition, now) };
};

const addTime = async (competitionId, host, seconds) => {
  const extra = Math.round(Number(seconds));
  if (!(extra > 0) || extra > rules.MAX_EXTRA_TIME_S) {
    throw new CompetitionError(400, 'Invalid extra time');
  }
  await loadAsHost(competitionId, host, 'add time', '');
  const competition = await competitionModel
    .findOneAndUpdate(
      {
        _id: competitionId,
        status: 'active',
        endedAt: null,
        timer: { $lte: rules.MAX_TIMER_S - extra },
        // Not in the last second: some players may already have handed in
        $expr: {
          $gt: [
            { $add: ['$startedAt', { $multiply: ['$timer', 1000] }] },
            new Date(Date.now() + 1000),
          ],
        },
      },
      { $inc: { timer: extra } },
      { new: true },
    )
    .select('status startedAt timer')
    .lean();
  if (!competition) throw new CompetitionError(400, 'The time can no longer be extended');

  scheduler.watch(competitionId, deadlineMsOf(competition));
  const clock = clockOf(competition);
  broadcast(mainChannel(competitionId), 'time-changed', {
    startedAt: competition.startedAt,
    timer: competition.timer,
    serverNow: clock.serverNow,
  });
  return { timer: competition.timer, startedAt: competition.startedAt, ...clock };
};

const finish = async (competitionId, host) => {
  const competition = await loadAsHost(
    competitionId,
    host,
    'force-end this competition',
    '',
  );
  const isMine = competition.status !== 'finished' && (await finalize(competitionId));
  scheduler.unwatch(competitionId);
  return { alreadyFinished: !isMine, status: 'finished' };
};

// ── Answering ───────────────────────────────────────────────────────────────

const ended = () =>
  new CompetitionError(400, 'Competition has already ended.', 'COMPETITION_FINISHED');

const assertRunning = (competition, now) => {
  if (competition.status === 'finished' || competition.endedAt) throw ended();
  const startMs = startMsOf(competition);
  if (
    competition.status !== 'active' ||
    (startMs && now < startMs - rules.EARLY_START_TOLERANCE_MS)
  ) {
    throw new CompetitionError(400, 'Competition has not started yet.', 'NOT_STARTED');
  }
  const deadlineMs = deadlineMsOf(competition);
  if (deadlineMs && now > deadlineMs + rules.HAND_IN_WAIT_MS + 1000) {
    throw new CompetitionError(400, 'Competition time has expired.', 'TIME_EXPIRED');
  }
};

/**
 * When a player finished. The browser says when the last question was answered
 * (in server time), so a slow connection costs nobody a place. It can't be in
 * the future, before the start, after the end, or long ago.
 */
const finishTime = (competition, claimed, now) => {
  const startMs = startMsOf(competition) || 0;
  const latest = Math.min(now, deadlineMsOf(competition) || now);
  const earliest = Math.max(startMs, now - rules.FINISH_BACKDATE_LIMIT_MS);
  const claimedMs = claimed ? new Date(claimed).getTime() : NaN;
  const wanted = Number.isFinite(claimedMs) ? claimedMs : now;
  return new Date(Math.max(startMs, Math.min(Math.max(wanted, earliest), latest)));
};

/** Earlier answers plus the new ones. Marked again here; the browser's marks are ignored. */
const mark = (key, previous, submitted) => {
  const answers = new Map();
  const put = (questionId, value) => {
    const question = key.find(questionId);
    const text = value === undefined || value === null ? '' : String(value).trim();
    if (!question || text === '') return;
    answers.set(String(question._id), {
      question,
      studentAnswer: text.slice(0, rules.MAX_ANSWER_LENGTH),
    });
  };
  (previous || []).forEach((answer) => put(answer.question, answer.studentAnswer));
  (Array.isArray(submitted) ? submitted : [])
    .slice(0, rules.MAX_QUESTIONS * 2)
    .forEach((answer) => answer && put(answer.question, answer.studentAnswer));

  const marked = [...answers.values()].map(({ question, studentAnswer }) => ({
    question: question._id,
    studentAnswer,
    isCorrect: isAnswerCorrect(question, studentAnswer),
  }));
  const score = marked.filter((answer) => answer.isCorrect).length;
  return { answers: marked, score, wrongAnswers: marked.length - score };
};

const isSameSheet = (before, after) =>
  (before || []).length === after.length &&
  after.every((answer, index) => {
    const old = before[index];
    return sameId(old.question, answer.question) && old.studentAnswer === answer.studentAnswer;
  });

/** What a player gets back: what is saved, never whether it is right. */
const receipt = (competitionId, player, extra = {}) => ({
  answers: (player.answers || []).map((answer) => ({
    question: aliasOf(competitionId, answer.question),
    studentAnswer: answer.studentAnswer,
  })),
  totalAnswered: (player.answers || []).length,
  finishedAt: player.finishedAt || null,
  ...extra,
});

const submitAnswers = async (competitionId, user, { answers, finished, finishedAt }) => {
  requireId(competitionId);
  markSeen(competitionId, user._id);

  for (let attempt = 0; attempt < 5; attempt++) {
    const now = Date.now();
    // Only this player's part is read: a class of 100 would otherwise load
    // everybody's answers for every single tap
    const competition = await competitionModel
      .findById(competitionId)
      .select({
        status: 1,
        startedAt: 1,
        endedAt: 1,
        timer: 1,
        participants: { $elemMatch: { student: user._id } },
      })
      .lean();
    if (!competition) throw notFound();
    assertRunning(competition, now);

    const me = competition.participants && competition.participants[0];
    if (!me) {
      throw new CompetitionError(
        403,
        'You are not a registered participant in this competition',
        'NOT_PARTICIPANT',
      );
    }
    // Handed in is handed in: nobody may finish early for a good time and go on answering
    if (me.finishedAt) return receipt(competitionId, me, { alreadyFinished: true });

    const sheet = mark(await answerKeyOf(competitionId), me.answers, answers);
    if (!finished && isSameSheet(me.answers, sheet.answers)) return receipt(competitionId, me);

    const changes = {
      answers: sheet.answers,
      totalAnswered: sheet.answers.length,
      score: sheet.score,
      wrongAnswers: sheet.wrongAnswers,
      revision: (me.revision || 0) + 1,
      ...(sheet.score !== (me.score || 0) && { scoredAt: new Date(now) }),
      ...(finished && { finishedAt: finishTime(competition, finishedAt, now) }),
    };
    const saved = await competitionModel.updateOne(
      {
        _id: competitionId,
        status: 'active',
        endedAt: null,
        participants: {
          $elemMatch: { _id: me._id, finishedAt: null, revision: me.revision || null },
        },
      },
      {
        $set: Object.fromEntries(
          Object.entries(changes).map(([field, value]) => [`participants.$.${field}`, value]),
        ),
      },
    );
    // Something changed in between (a second tab, the end of the competition): look again
    if (!saved.matchedCount) continue;

    broadcast(hostChannel(competitionId), 'score-updated', {
      studentId: String(user._id),
      userName: user.userName,
      score: changes.score,
      totalAnswered: changes.totalAnswered,
      wrongAnswers: changes.wrongAnswers,
      scoredAt: changes.scoredAt || me.scoredAt || null,
      finished: Boolean(finished),
      finishedAt: changes.finishedAt || null,
    });
    if (finished) scheduler.somethingChanged(competitionId);
    return receipt(competitionId, { ...me, ...changes });
  }
  throw new CompetitionError(503, 'Your answer could not be saved. Please try again.', 'BUSY');
};

module.exports = {
  addTime,
  create,
  details,
  findByCode,
  finish,
  historyOfStudent,
  join,
  kick,
  listForHost,
  openForStudent,
  rematch,
  remove,
  start,
  status,
  submitAnswers,
  summon,
};
