const userModel = require('../../../../DB/models/user.model');
const generateCode = require('../../../services/generateVerificationCode');
const sendEmail = require('../../../services/sendEmail');

const resendVerificationCode = async (req, res) => {
  try {
    const user = await userModel.findOne({ email: String(req.body.email || '').trim() });
    if (!user) return res.json({ message: 'No account uses this email' });

    user.verificationCode = generateCode();
    await user.save();
    const message = `<div style="padding: 10px 30px;">
      <p style="font-size: 20px; font-weight: bold; color: #000;">Welcome ${user.userName}, we are happy to have you. Your verification code is</p>
      <p style="font-size: 40px; font-weight: bold; color: #000;">${user.verificationCode}</p>
    </div>`;
    sendEmail(user.email, message, 'Account verification', 'Abacus Heroes');
    return res.json({ message: 'success' });
  } catch (error) {
    return res.status(502).json({ message: error.message });
  }
};

module.exports = resendVerificationCode;
