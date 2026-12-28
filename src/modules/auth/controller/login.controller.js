const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const userModel = require('../../../../DB/models/user.model');
const { env } = require('../../../config/env');
const {
  generateUniqueReferralCode,
  getUnlockDetails,
} = require('../../../services/referral.service');
const { checkAndApplyTopsorobanTrial } = require('../../../services/topsorobanTrial.service');

const DAY_MS = 24 * 60 * 60 * 1000;
const WRONG = { message: 'Incorrect username or password' };

/** People log in with their e-mail, user name or phone number. */
const accountQuery = (input) => {
  const phone = input.replace(/[^\d+]/g, '');
  const ways = [{ email: input.toLowerCase() }, { userName: input }, { email: input }];
  if (phone.length >= 7) ways.push({ phone }, { phone: input });
  return { $or: ways };
};

const login = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.json(WRONG);

    const user = await userModel
      .findOne(accountQuery(String(email).trim()))
      // Only what the site shows. The school's own login data must never leave the server.
      .populate({ path: 'createdBy', select: 'userName role isPaid createdBy' })
      .populate({ path: 'subject', select: 'schoolSubjectName' })
      .populate({ path: 'assignedSystemList', select: 'systemName' });
    if (!user) return res.json(WRONG);

    const isRight = user.password && (await bcrypt.compare(String(password), user.password));
    if (!isRight) return res.json(WRONG);
    res.locals.accepted = true;

    if (!user.verify) return res.json({ message: 'Please verify your account first' });
    if (user.disable) {
      return res.json({ message: 'This account has been disabled. Please contact support' });
    }
    const trial = await checkAndApplyTopsorobanTrial(user);
    if (trial.isExpired) return res.json({ message: trial.message });

    if (!user.referralCode) {
      user.referralCode = await generateUniqueReferralCode();
      await user.save();
    }
    const unlock = getUnlockDetails(user);
    const school = user.createdBy;

    return res.json({
      message: 'success',
      userToken: jwt.sign({ id: user._id }, env.tokenSecret),
      userName: user.userName,
      role: user.role,
      userID: user._id,
      phone: user.phone,
      createdBy: school ? { _id: school._id, userName: school.userName, role: school.role } : null,
      subject: user.subject,
      assignedSystemList: user.assignedSystemList || [],
      trialStartedAt: user.trialStartedAt,
      trialEndsAt: user.trialEndsAt,
      isPaid: user.isPaid,
      remainingDays: user.trialEndsAt
        ? Math.max(0, Math.ceil((user.trialEndsAt.getTime() - Date.now()) / DAY_MS))
        : null,
      referralCode: unlock.referralCode,
      referralCount: unlock.referralCount,
      featuresUnlockedUntil: unlock.unlockedUntil,
      sharePassExpiresAt: unlock.sharePassExpiresAt,
      isFeaturesUnlocked: unlock.isUnlocked,
      featuresRemainingDays: unlock.daysRemaining,
    });
  } catch (error) {
    return res.status(502).json({ message: error.message });
  }
};

module.exports = login;
