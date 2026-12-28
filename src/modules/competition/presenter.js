const { keypadFor } = require('./grading');
const { aliasOf, questionsForPlayer, reviewFor } = require('./questions');
const { rankPlayers } = require('./ranking');
const { clockOf } = require('./timing');

/** Turns a competition into what the person asking is allowed to see. */

const playerId = (player) => {
  const student = player.student && player.student._id ? player.student._id : player.student;
  return String(student || player.guestId || player._id);
};

const nameOf = (player) =>
  (player.student && player.student.userName) ||
  player.guestName ||
  (player.guestId ? 'Guest' : 'Deleted student');

const ranked = (competition) => {
  const isOver = competition.status === 'finished';
  return rankPlayers(competition.participants)
    .map((player, index) => ({
      player,
      rank: isOver && player.finalRank ? player.finalRank : index + 1,
    }))
    .sort((a, b) => a.rank - b.rank);
};

const base = (competition, questionsCount) => ({
  _id: competition._id,
  title: competition.title,
  status: competition.status,
  timer: competition.timer,
  startedAt: competition.startedAt || null,
  endedAt: competition.status === 'finished' ? competition.endedAt || null : null,
  createdAt: competition.createdAt,
  settings: {
    shuffleQuestions: Boolean(competition.settings && competition.settings.shuffleQuestions),
    showAnswers: !competition.settings || competition.settings.showAnswers !== false,
  },
  questionsCount,
  ...clockOf(competition),
});

/** The host sees everything. */
const forHost = (competition, questions, { isPresent }) => ({
  ...base(competition, questions.length),
  code: competition.code || null,
  createdBy: competition.createdBy,
  questions,
  participants: ranked(competition).map(({ player, rank }) => ({
    _id: player._id,
    student: {
      _id: playerId(player),
      userName: nameOf(player),
      email: (player.student && player.student.email) || '',
    },
    rank,
    finalRank: player.finalRank,
    score: player.score || 0,
    totalAnswered: player.totalAnswered || 0,
    wrongAnswers: player.wrongAnswers || 0,
    answers: player.answers || [],
    joinedAt: player.joinedAt,
    scoredAt: player.scoredAt,
    finishedAt: player.finishedAt || null,
    coinsAwarded: player.coinsAwarded || 0,
    online: competition.status === 'finished' ? undefined : isPresent(playerId(player)),
  })),
});

/**
 * Everyone else. While the competition runs nobody learns whether an answer was
 * right, not even their own: trying the choices one by one would be enough to
 * win. All scores come out together at the end.
 */
const forPlayer = (competition, questions, viewerId) => {
  const isOver = competition.status === 'finished';
  const isMe = (player) => Boolean(viewerId) && playerId(player) === String(viewerId);
  const me = (competition.participants || []).find(isMe);
  const showQuestions = Boolean(me) && competition.status !== 'lobby';

  const myAnswers = (player) =>
    (player.answers || []).map((answer) => ({
      question: aliasOf(competition._id, answer.question),
      studentAnswer: answer.studentAnswer,
      ...(isOver && { isCorrect: Boolean(answer.isCorrect) }),
    }));

  const participants = isOver
    ? ranked(competition).map(({ player, rank }) => ({
        _id: player._id,
        student: { _id: playerId(player), userName: nameOf(player) },
        rank,
        finalRank: player.finalRank,
        score: player.score || 0,
        totalAnswered: player.totalAnswered || 0,
        wrongAnswers: player.wrongAnswers || 0,
        finishedAt: player.finishedAt || null,
        coinsAwarded: player.coinsAwarded || 0,
        answers: isMe(player) ? myAnswers(player) : [],
      }))
    : (competition.participants || []).map((player) => ({
        _id: player._id,
        student: { _id: playerId(player), userName: nameOf(player) },
        joinedAt: player.joinedAt,
        finishedAt: player.finishedAt || null,
        ...(isMe(player)
          ? { answers: myAnswers(player), totalAnswered: player.totalAnswered || 0 }
          : { answers: [] }),
      }));

  const view = {
    ...base(competition, questions.length),
    createdBy: competition.createdBy && {
      _id: competition.createdBy._id,
      userName: competition.createdBy.userName,
    },
    questions: showQuestions ? questionsForPlayer(competition, questions, viewerId) : [],
    participants,
  };
  if (showQuestions) view.keypad = keypadFor(questions);
  if (isOver && me && view.settings.showAnswers) {
    view.review = reviewFor(competition, questions, me.answers, view.questions);
  }
  return view;
};

module.exports = { forHost, forPlayer, playerId, nameOf };
