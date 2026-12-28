const bcrypt = require('bcryptjs');
const userModel = require('../../../../DB/models/user.model');
const generateCode = require('../../../services/generateVerificationCode');
const sendEmail = require('../../../services/sendEmail');

const VALID_MS = 15 * 60 * 1000;
const NO_ACCOUNT = { message: 'No account uses this email' };
const MIN_PASSWORD_LENGTH = 4;

const findByEmail = (email) => {
  const address = String(email || '').trim();
  if (!address) return null;
  return userModel.findOne({ $or: [{ email: address }, { email: address.toLowerCase() }] });
};
const isStillValid = (user) =>
  Boolean(user.resetPasswordExpiresAt) && user.resetPasswordExpiresAt.getTime() > Date.now();
const validUntil = () => new Date(Date.now() + VALID_MS);

/** Step 1: send a code by e-mail. */
const resetPasswordCode = async (req, res) => {
  try {
    const user = await findByEmail(req.body.email);
    if (!user) return res.json(NO_ACCOUNT);

    user.resetPasswordCode = generateCode();
    user.resetPasswordExpiresAt = validUntil();
    user.checkresetPasswordCode = false;
    await user.save();

    const message = `<div style="padding: 10px 30px;">
      <p style="font-size: 20px; font-weight: bold; color: #000;">Hello ${user.userName}, use this code to set a new password. It is valid for 15 minutes.</p>
      <p style="font-size: 40px; font-weight: bold; color: #000;">${user.resetPasswordCode}</p>
    </div>`;
    sendEmail(user.email, message, 'Password reset request', 'Abacus Heroes');
    return res.json({ message: 'success' });
  } catch (error) {
    return res.status(502).json({ message: error.message });
  }
};

/** Step 2: the code from the e-mail. It works once. */
const checkresetPasswordCode = async (req, res) => {
  try {
    const user = await findByEmail(req.body.email);
    if (!user) return res.json(NO_ACCOUNT);

    const code = String(req.body.resetPasswordCode || '').trim();
    // An account that never asked for a code has none: that must not count as a match
    const isRight = Boolean(user.resetPasswordCode) && user.resetPasswordCode === code;
    if (!isRight || !isStillValid(user)) return res.json({ message: 'Invalid verification code' });

    res.locals.accepted = true;
    user.resetPasswordCode = undefined;
    user.resetPasswordExpiresAt = validUntil();
    user.checkresetPasswordCode = true;
    await user.save();
    return res.json({ message: 'success' });
  } catch (error) {
    return res.status(502).json({ message: error.message });
  }
};

/** Step 3: the new password, soon after step 2. */
const resetPassword = async (req, res) => {
  try {
    const { password, cPassword } = req.body;
    const user = await findByEmail(req.body.email);
    if (!user) return res.json(NO_ACCOUNT);
    if (!user.checkresetPasswordCode || !isStillValid(user)) {
      return res.json({ message: 'Ask for a new verification code first' });
    }
    if (!password || String(password).length < MIN_PASSWORD_LENGTH) {
      return res.json({ message: 'Password must be at least 4 characters long' });
    }
    if (password !== cPassword) return res.json({ message: 'Passwords do not match' });

    user.password = await bcrypt.hash(String(password), Number(process.env.SALTROUNDS));
    user.checkresetPasswordCode = false;
    user.resetPasswordCode = undefined;
    user.resetPasswordExpiresAt = undefined;
    await user.save();
    return res.json({ message: 'success' });
  } catch (error) {
    return res.status(502).json({ message: error.message });
  }
};

module.exports = { resetPasswordCode, checkresetPasswordCode, resetPassword };
