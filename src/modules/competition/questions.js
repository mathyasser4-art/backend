const crypto = require('crypto');
const questionModel = require('../../../DB/models/question.model');
const competitionModel = require('../../../DB/models/competition.model');
const { env } = require('../../config/env');
const { shuffleAndBalanceMCQ } = require('../../services/mcqShuffle.service');
const { seededRandom, shuffled } = require('../../utils/seededRandom');
const { correctAnswersOf } = require('./grading');

const SNAPSHOT_FIELDS =
  'question questionPic answer correctAnswer wrongAnswer typeOfAnswer correctPicAnswer wrongPicAnswer questionPoints';

/** Fields that give the answer away and must never reach a player during the competition. */
const ANSWER_FIELDS = ['correctAnswer', 'answer', 'correctPicAnswer', 'answerPic', 'answerPicID'];

/** The questions with the given ids, in the given order. Deleted ones are left out. */
const loadFromBank = async (questionIds) => {
  const found = await questionModel
    .find({ _id: { $in: questionIds } })
    .select(SNAPSHOT_FIELDS)
    .lean();
  const byId = new Map(found.map((question) => [String(question._id), question]));
  return questionIds.map((id) => byId.get(String(id))).filter(Boolean);
};

/** The questions of a competition: the ones it was started with, or the current ones in a lobby. */
const questionsOf = async (competitionId) => {
  const competition = await competitionModel
    .findById(competitionId)
    .select('questions +snapshot')
    .lean();
  if (!competition) return [];
  if (competition.snapshot && competition.snapshot.length) return competition.snapshot;
  return loadFromBank(competition.questions || []);
};

/**
 * Players get their own name for every question instead of its real id. With the
 * real id the answer could be looked up through the practice pages.
 */
const aliasOf = (competitionId, questionId) =>
  crypto
    .createHmac('sha256', env.tokenSecret)
    .update(`${competitionId}:${questionId}`)
    .digest('hex')
    .slice(0, 24);

// Marking an answer needs the questions of the running competition over and over
const CACHE_MS = 60 * 1000;
const cache = new Map();

/** The questions of a started competition, ready for marking. */
const answerKeyOf = async (competitionId) => {
  const id = String(competitionId);
  const cached = cache.get(id);
  if (cached && cached.expiresAt > Date.now()) return cached.key;

  const questions = await questionsOf(id);
  const byId = new Map();
  questions.forEach((question) => {
    byId.set(String(question._id), question);
    byId.set(aliasOf(id, question._id), question);
  });
  const key = { count: questions.length, find: (questionId) => byId.get(String(questionId)) };

  if (cache.size > 200) cache.clear();
  if (questions.length) cache.set(id, { key, expiresAt: Date.now() + CACHE_MS });
  return key;
};

const forgetAnswerKey = (competitionId) => cache.delete(String(competitionId));

/**
 * The questions as one player sees them: without answers, with the choices mixed.
 * The order belongs to the player and stays the same when the page is refreshed.
 */
const questionsForPlayer = (competition, questions, playerId) => {
  const random = seededRandom(`${competition._id}:${playerId}`);
  const ordered =
    competition.settings && competition.settings.shuffleQuestions
      ? shuffled(questions, random)
      : questions;
  return shuffleAndBalanceMCQ(ordered, { sanitize: true, random }).map((question) => {
    const visible = { ...question, _id: aliasOf(competition._id, question._id) };
    ANSWER_FIELDS.forEach((field) => delete visible[field]);
    return visible;
  });
};

/**
 * Question, given answer and right answer, for "review my answers" after the
 * end. In the order this player had them.
 */
const reviewFor = (competition, questions, answers, playersQuestions) => {
  const byAlias = new Map(
    questions.map((question) => [aliasOf(competition._id, question._id), question]),
  );
  const given = new Map((answers || []).map((answer) => [String(answer.question), answer]));
  return playersQuestions.map(({ _id }) => {
    const question = byAlias.get(_id);
    const answer = given.get(String(question._id));
    return {
      question: question.question,
      questionPic: question.questionPic,
      typeOfAnswer: question.typeOfAnswer,
      correctAnswer: correctAnswersOf(question)[0] || null,
      studentAnswer: answer ? answer.studentAnswer : null,
      isCorrect: Boolean(answer && answer.isCorrect),
    };
  });
};

module.exports = {
  aliasOf,
  answerKeyOf,
  forgetAnswerKey,
  loadFromBank,
  questionsForPlayer,
  questionsOf,
  reviewFor,
};
