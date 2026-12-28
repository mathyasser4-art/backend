const mongoose = require('mongoose');
const competitionEventModel = require('../../../DB/models/competitionEvent.model');
const userModel = require('../../../DB/models/user.model');
const { idOf, studentsOfHost } = require('../../services/roster.service');

/**
 * Competition cards: a school announces a tournament, its teachers put their
 * students on the list, and the school exports the list.
 */

const NOT_FOUND = { message: 'Competition event card not found' };
const PEOPLE = [
  { path: 'registrations.student', select: 'userName email role' },
  { path: 'registrations.teacher', select: 'userName email role' },
];

// These accounts are a school of their own; everyone else belongs to one
const SCHOOL_ROLES = ['School', 'Grade', 'Admin', 'Organization'];

const isStudent = (user) => ['Student', 'User'].includes(user.role);
const schoolOf = (user) =>
  SCHOOL_ROLES.includes(user.role) || !user.createdBy ? user._id : idOf(user.createdBy);

/** Everyone who works for the same school. */
const colleaguesOf = (user) => {
  const school = schoolOf(user);
  return userModel.distinct('_id', {
    role: { $nin: ['Student', 'User'] },
    $or: [{ _id: school }, { createdBy: school }],
  });
};

/** The card with this id, if it is from the user's own school. */
const findCard = async (eventId, user) => {
  if (!mongoose.isValidObjectId(eventId)) return null;
  if (user.role === 'Admin') return competitionEventModel.findById(eventId);
  return competitionEventModel.findOne({
    _id: eventId,
    createdBy: { $in: await colleaguesOf(user) },
  });
};

/** Only who made the card, or the school itself, may change it. */
const mayManage = (user, card) =>
  SCHOOL_ROLES.includes(user.role) || String(card.createdBy) === String(user._id);

const parseDate = (value) => {
  if (!value) return { date: null };
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? { error: 'Invalid event date' } : { date };
};

const handle = (action) => async (req, res) => {
  try {
    await action(req, res);
  } catch (error) {
    console.error(`[competition cards] ${req.method} ${req.path} failed:`, error);
    res.status(502).json({ message: error.message });
  }
};

const createCompetitionEvent = handle(async (req, res) => {
  const user = req.userData;
  if (isStudent(user)) {
    return res.status(403).json({ message: 'You do not have access to create competition cards' });
  }
  const title = String(req.body.title || '').trim();
  if (!title) return res.status(400).json({ message: 'Competition title is required' });
  const { date, error } = parseDate(req.body.eventDate);
  if (error) return res.status(400).json({ message: error });

  const event = await competitionEventModel.create({
    title,
    description: String(req.body.description || ''),
    eventDate: date || undefined,
    createdBy: user._id,
  });
  return res.status(201).json({ message: 'success', event });
});

const getSchoolCompetitionEvents = handle(async (req, res) => {
  if (isStudent(req.userData)) return res.json({ message: 'success', events: [] });
  const events = await competitionEventModel
    .find({ createdBy: { $in: await colleaguesOf(req.userData) } })
    .populate(PEOPLE)
    .sort({ _id: -1 })
    .lean();
  // Accounts that were deleted since
  events.forEach((event) => {
    event.registrations = event.registrations.filter((entry) => entry.student && entry.teacher);
  });
  return res.json({ message: 'success', events });
});

/** Replaces the students this teacher has on the list. Other teachers' students stay. */
const registerStudentsForEvent = handle(async (req, res) => {
  const user = req.userData;
  if (isStudent(user)) {
    return res.status(403).json({ message: 'Only teachers can register students' });
  }
  const { studentIds } = req.body;
  if (!Array.isArray(studentIds)) {
    return res.status(400).json({ message: 'studentIds must be an array' });
  }
  const card = await findCard(req.params.eventId, user);
  if (!card) return res.status(404).json(NOT_FOUND);

  const wanted = [...new Set(studentIds.map(String))].filter(mongoose.isValidObjectId);
  const students = await userModel.distinct('_id', {
    $and: [{ _id: { $in: wanted } }, await studentsOfHost(user)],
  });
  const registeredAt = new Date();
  // Two small steps on the database itself, so two teachers saving at the same
  // moment can't wipe out each other's list
  await competitionEventModel.bulkWrite([
    {
      updateOne: {
        filter: { _id: card._id },
        update: { $pull: { registrations: { teacher: user._id } } },
      },
    },
    {
      updateOne: {
        filter: { _id: card._id },
        update: {
          $push: {
            registrations: {
              $each: students.map((student) => ({ teacher: user._id, student, registeredAt })),
            },
          },
        },
      },
    },
  ]);
  const event = await competitionEventModel.findById(card._id).populate(PEOPLE);
  return res.json({ message: 'success', event });
});

const updateCompetitionEvent = handle(async (req, res) => {
  const card = await findCard(req.params.eventId, req.userData);
  if (!card) return res.status(404).json(NOT_FOUND);
  if (!mayManage(req.userData, card)) {
    return res
      .status(403)
      .json({ message: 'You do not have access to edit this competition card' });
  }

  const { title, description, eventDate } = req.body;
  if (title !== undefined && !String(title).trim()) {
    return res.status(400).json({ message: 'Competition title is required' });
  }
  const { date, error } = parseDate(eventDate);
  if (error) return res.status(400).json({ message: error });

  if (title !== undefined) card.title = String(title).trim();
  if (description !== undefined) card.description = String(description);
  if (eventDate !== undefined) card.eventDate = date;
  await card.save();
  return res.json({ message: 'success', event: card });
});

const deleteCompetitionEvent = handle(async (req, res) => {
  const card = await findCard(req.params.eventId, req.userData);
  if (!card) return res.status(404).json(NOT_FOUND);
  if (!mayManage(req.userData, card)) {
    return res
      .status(403)
      .json({ message: 'You do not have access to delete this competition card' });
  }
  await competitionEventModel.deleteOne({ _id: card._id });
  return res.json({ message: 'success' });
});

module.exports = {
  createCompetitionEvent,
  getSchoolCompetitionEvents,
  registerStudentsForEvent,
  updateCompetitionEvent,
  deleteCompetitionEvent,
};
