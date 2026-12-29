/**
 * Looks after single accounts from the command line, for everything the website
 * has no button for. Uses the database from the settings (.env).
 *
 *   npm run account -- find   <who>
 *   npm run account -- paid   <who> [yes|no]          a school: with everybody in it
 *   npm run account -- unlock <who> [days|lifetime|no]  games and competitions
 *   npm run account -- role   <who> <Student|Teacher|School|…>
 *   npm run account -- school <who> <school>          puts the account into a school
 *   npm run account -- create <name> <phone> <password> [role] [school]
 *
 * <who> is a user name, an e-mail address, a phone number or an id.
 */
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const { env, settingProblems } = require('../src/config/env');
const User = require('../DB/models/user.model');

const DAY_MS = 24 * 60 * 60 * 1000;
const FOREVER = new Date('2099-12-31T23:59:59Z');
const ROLES = User.schema.path('role').enumValues;

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const onlyDigits = (text) => text.replace(/[^\d+]/g, '');

const findAccount = async (who, filter = {}) => {
  const text = String(who || '').trim();
  if (!text) throw new Error('Which account? Give a user name, e-mail, phone number or id.');
  const ways = [
    { userName: new RegExp(`^${escapeRegex(text)}$`, 'i') },
    { email: text.toLowerCase() },
    ...(onlyDigits(text).length >= 7 ? [{ phone: onlyDigits(text) }] : []),
    ...(mongoose.isValidObjectId(text) ? [{ _id: text }] : []),
  ];
  const found = await User.find({ ...filter, $or: ways }).limit(5);
  if (found.length === 0) throw new Error(`No account found for "${text}".`);
  if (found.length > 1) {
    const list = found.map((user) => `  ${user._id}  ${user.role}  ${user.userName}`).join('\n');
    throw new Error(`More than one account fits, please use the id:\n${list}`);
  }
  return found[0];
};

const describe = (user) => ({
  id: String(user._id),
  name: user.userName,
  role: user.role,
  paid: user.isPaid,
  disabled: user.disable,
  verified: user.verify,
  school: user.createdBy ? String(user.createdBy) : null,
  gamesUntil: user.featuresUnlockedUntil,
});

const commands = {
  find: async ([who]) => describe(await findAccount(who)),

  paid: async ([who, answer = 'yes']) => {
    const user = await findAccount(who);
    const isPaid = answer !== 'no';
    // Paying also opens an account that was blocked
    const change = isPaid ? { isPaid, disable: false } : { isPaid };
    Object.assign(user, change);
    await user.save();
    if (user.role === 'School') await User.updateMany({ createdBy: user._id }, change);
    return describe(user);
  },

  unlock: async ([who, until = 'lifetime']) => {
    const user = await findAccount(who);
    const days = Number(until);
    if (until === 'no') {
      user.featuresUnlockedUntil = null;
      user.sharePassExpiresAt = null;
    } else if (until === 'lifetime') user.featuresUnlockedUntil = FOREVER;
    else if (days > 0) user.featuresUnlockedUntil = new Date(Date.now() + days * DAY_MS);
    else throw new Error('For how long? Give a number of days, "lifetime" or "no".');
    await user.save();
    return describe(user);
  },

  role: async ([who, role]) => {
    if (!ROLES.includes(role)) throw new Error(`The role must be one of: ${ROLES.join(', ')}`);
    const user = await findAccount(who);
    user.role = role;
    await user.save();
    return describe(user);
  },

  school: async ([who, schoolName]) => {
    const school = await findAccount(schoolName, { role: 'School' });
    const user = await findAccount(who);
    user.createdBy = school._id;
    await user.save();
    return describe(user);
  },

  create: async ([userName, phone, password, role = 'Student', schoolName]) => {
    if (!userName || !phone || !password) throw new Error('Needed: name, phone and password.');
    if (!ROLES.includes(role)) throw new Error(`The role must be one of: ${ROLES.join(', ')}`);
    const number = onlyDigits(phone);
    const taken = await User.exists({
      $or: [{ userName: new RegExp(`^${escapeRegex(userName)}$`, 'i') }, { phone: number }],
    });
    if (taken) throw new Error('An account with this name or phone number exists already.');
    const school = schoolName ? await findAccount(schoolName, { role: 'School' }) : null;
    const user = await User.create({
      userName: userName.trim(),
      email: `${number}@abacusheroes.com`,
      phone: number,
      password: await bcrypt.hash(password, Number(process.env.SALTROUNDS)),
      role,
      createdBy: school ? school._id : undefined,
      verify: true,
      isPaid: true,
    });
    return describe(user);
  },
};

/** One command with its words, for example run(['paid', 'Mona', 'yes']). */
const run = async ([name, ...words]) => {
  const command = Object.prototype.hasOwnProperty.call(commands, name) && commands[name];
  if (!command) throw new Error(`Unknown command. There is: ${Object.keys(commands).join(', ')}`);
  return command(words);
};

const main = async () => {
  const problem = settingProblems().find((text) => text.startsWith('MONGO_CONNECTION_STRING'));
  if (problem) throw new Error(`${problem}. See .env.example.`);
  await mongoose.connect(env.mongoUrl, { serverSelectionTimeoutMS: 5000 });
  try {
    console.log(await run(process.argv.slice(2)));
  } finally {
    await mongoose.disconnect();
  }
};

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { run };
