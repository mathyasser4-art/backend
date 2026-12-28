const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;

const answerSchema = new mongoose.Schema(
  {
    question: { type: ObjectId, ref: 'question' },
    studentAnswer: String,
    isCorrect: Boolean,
  },
  { _id: false },
);

const participantSchema = new mongoose.Schema({
  student: { type: ObjectId, ref: 'user' },
  // Only in old competitions, from the time guests could play
  guestId: String,
  guestName: String,

  joinedAt: Date,
  answers: [answerSchema],
  totalAnswered: { type: Number, default: 0 },
  score: { type: Number, default: 0 },
  wrongAnswers: { type: Number, default: 0 },
  /** When the current score was reached. */
  scoredAt: Date,
  /** When the player answered the last question, or the time ran out. */
  finishedAt: Date,
  /** Goes up with every saved answer, so two open tabs can't overwrite each other. */
  revision: Number,

  // Written once, when the competition ends
  finalRank: Number,
  coinsAwarded: { type: Number, default: 0 },
});

const competitionSchema = new mongoose.Schema({
  title: { type: String, required: [true, 'Competition title is required'] },
  createdBy: {
    type: ObjectId,
    ref: 'user',
    required: [true, 'CreatedBy user ID is required'],
  },
  questions: { type: [ObjectId], ref: 'question' },
  /**
   * The questions exactly as they were when the competition started. Results
   * stay correct when a question is edited or deleted later. Not loaded unless
   * asked for.
   */
  snapshot: { type: [mongoose.Schema.Types.Mixed], default: undefined, select: false },
  questionsCount: Number,

  /** Length in seconds. */
  timer: { type: Number, default: 300 },
  settings: {
    /** Give every student the questions in a different order. */
    shuffleQuestions: { type: Boolean, default: false },
    /** Let students see the right answers once the competition is over. */
    showAnswers: { type: Boolean, default: true },
  },

  /** Short number students can type to join. Removed when the competition ends. */
  code: String,
  status: { type: String, enum: ['lobby', 'active', 'finished'], default: 'lobby' },
  startedAt: Date,
  /** Set first when a competition ends: from then on no answer is accepted. */
  endedAt: Date,
  /** The podium coins have been paid out. */
  coinsPaid: Boolean,
  /** When the teacher received coins for running this competition. */
  hostRewardedAt: Date,

  participants: [participantSchema],
  /** Players the teacher sent away: they can't come back by themselves. */
  removedStudents: { type: [ObjectId], ref: 'user', default: [] },

  createdAt: { type: Date, default: Date.now },
});

competitionSchema.index({ createdBy: 1, status: 1, createdAt: -1 });
competitionSchema.index({ 'participants.student': 1, status: 1, endedAt: -1 });
competitionSchema.index({ status: 1 });
competitionSchema.index({ coinsPaid: 1 }, { partialFilterExpression: { coinsPaid: false } });
competitionSchema.index({ code: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model('competition', competitionSchema);
