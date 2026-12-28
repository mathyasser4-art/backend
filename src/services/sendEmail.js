const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.SENDEREMAIL,
    pass: process.env.PASSWORD,
  },
});

/**
 * Sends an e-mail in the background. A mail problem is logged and never stops
 * the request, or the server.
 */
const sendEmail = async (sendTo, message, subject, senderName) => {
  if (!process.env.SENDEREMAIL || !process.env.PASSWORD) {
    console.warn(`[mail] '${subject}' was not sent: no mail account is set up`);
    return;
  }
  try {
    await transporter.sendMail({
      from: { name: senderName, address: process.env.SENDEREMAIL },
      to: sendTo,
      subject,
      html: message,
    });
  } catch (error) {
    console.error(`[mail] '${subject}' was not sent:`, error.message);
  }
};

module.exports = sendEmail;
