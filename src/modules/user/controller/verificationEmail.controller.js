const userModel = require('../../../../DB/models/user.model');

const verificationEmail = async (req, res) => {
  try {
    const code = String(req.body.verificationCode || '').trim();
    const user = await userModel.findOne({ email: String(req.body.email || '').trim() });
    if (!user) return res.json({ message: 'No account uses this email' });
    if (!user.verificationCode || user.verificationCode !== code) {
      return res.json({ message: 'Invalid verification code' });
    }
    res.locals.accepted = true;
    user.verify = true;
    user.verificationCode = undefined;
    await user.save();
    return res.json({ message: 'success' });
  } catch (error) {
    return res.status(502).json({ message: error.message });
  }
};

module.exports = verificationEmail;
