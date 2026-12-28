const mongoose = require('mongoose');
const DailyVisit = require('../../../DB/models/dailyVisit.model');
const userModel = require('../../../DB/models/user.model');
const { idOf } = require('../../services/roster.service');

/** Who is on the site right now, and who was here on which day. */

const ONLINE_MS = 60 * 1000;
const SCHOOL_ROLES = ['School', 'Grade', 'IT', 'Teacher', 'Supervisor', 'Organization'];

const sessions = new Map(); // session id → { timestamp, userId, role, userName, schoolId }

setInterval(() => {
  const tooOld = Date.now() - ONLINE_MS;
  sessions.forEach((session, id) => {
    if (session.timestamp < tooOld) sessions.delete(id);
  });
}, 30 * 1000).unref();

const today = () => new Date().toISOString().split('T')[0];

const schoolOf = async (userId) => {
  const user = await userModel.findById(userId).select('role createdBy').lean();
  if (!user) return null;
  return user.role === 'School' ? user._id : user.createdBy || null;
};

const heartbeat = async (req, res) => {
  try {
    const { sessionId, role, userName, schoolId } = req.body;
    const userId = mongoose.isValidObjectId(req.body.userId) ? req.body.userId : null;
    let school = mongoose.isValidObjectId(schoolId) ? schoolId : null;

    if (sessionId) {
      sessions.set(String(sessionId), {
        timestamp: Date.now(),
        userId,
        role: role || 'Visitor',
        userName: userName || 'Anonymous',
        schoolId: school,
      });
    }

    if (userId && role && role !== 'Visitor') {
      school = school || (await schoolOf(userId));
      await DailyVisit.updateOne(
        { date: today(), userId },
        {
          $set: { role, userName, lastSeen: new Date(), ...(school && { schoolId: school }) },
          $setOnInsert: { firstSeen: new Date() },
        },
        { upsert: true },
      );
    }
    res.json({ success: true });
  } catch (error) {
    // Two tabs reporting the first visit of the day in the same moment
    if (error.code === 11000) return res.json({ success: true });
    return res.status(500).json({ error: error.message });
  }
  return undefined;
};

/** The accounts the person asking may see. Null means everybody (Admin). */
const visibleUsers = async (user) => {
  if (user.role === 'Admin') return null;
  if (!SCHOOL_ROLES.includes(user.role)) return { schoolIds: new Set(), userIds: new Set() };

  const ownsAccounts = ['School', 'Grade', 'Organization'].includes(user.role);
  const schoolIds = [
    ownsAccounts ? user._id : idOf(user.createdBy) || user._id,
    ...(user.role === 'Organization' ? user.schoolsList || [] : []),
  ].map(String);
  const users = await userModel.distinct('_id', {
    $or: [{ _id: { $in: schoolIds } }, { createdBy: { $in: schoolIds } }],
  });
  return { schoolIds: new Set(schoolIds), userIds: new Set(users.map(String)) };
};

const liveStats = async (req, res) => {
  try {
    const visible = await visibleUsers(req.userData);
    const users = [...sessions.values()].filter(
      (session) =>
        !visible ||
        visible.schoolIds.has(String(session.schoolId)) ||
        visible.userIds.has(String(session.userId)),
    );
    res.json({ success: true, totalVisitors: users.length, users });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

const historicalStats = async (req, res) => {
  try {
    const { startDate, endDate, date } = req.query;
    const from = startDate || (endDate ? undefined : date || today());
    const to = endDate || (startDate ? undefined : date || today());
    const query = {
      date: { ...(from && { $gte: String(from) }), ...(to && { $lte: String(to) }) },
    };

    const visible = await visibleUsers(req.userData);
    if (visible) {
      query.$or = [
        { schoolId: { $in: [...visible.schoolIds] } },
        { userId: { $in: [...visible.userIds] } },
      ];
    }
    const users = await DailyVisit.find(query).sort({ date: -1, lastSeen: -1 }).lean();
    res.json({
      success: true,
      startDate: startDate || date || today(),
      endDate: endDate || date || today(),
      users,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

module.exports = { heartbeat, liveStats, historicalStats };
