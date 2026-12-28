const userModel = require('../../../../DB/models/user.model');
const handle = require('../../../middleware/handle');
const { createAccount, updateAccount } = require('../../../services/schoolAccounts');

/** The people who look after a school's computers. Only the school itself opens these pages. */

const ofSchool = (req) => ({ role: 'IT', createdBy: req.userData._id });

const sendList = async (req, res) => {
  const allIT = await userModel.find(ofSchool(req)).select('userName email');
  res.json({ message: 'success', allIT, numberOfIt: allIT.length });
};

const getIT = handle(async (req, res) => {
  if (await userModel.exists(ofSchool(req))) return sendList(req, res);
  return res.json({ message: 'There is no any IT yet.' });
});

const addIT = handle(async (req, res) => {
  const { userName } = req.body;
  if (await userModel.exists({ ...ofSchool(req), userName })) {
    return res.json({ message: 'This IT name is already registered' });
  }
  await createAccount('IT', req.body, { createdBy: req.userData._id });
  return sendList(req, res);
});

const updateIT = handle(async (req, res) => {
  const updated = await updateAccount('IT', req.params.itID, ofSchool(req), req.body);
  if (!updated) return res.json({ message: 'This IT is not found' });
  return sendList(req, res);
});

const deleteIT = handle(async (req, res) => {
  const removed = await userModel.findOneAndDelete({ ...ofSchool(req), _id: req.params.itID });
  if (!removed) return res.json({ message: 'This IT is not found' });
  return sendList(req, res);
});

module.exports = { addIT, getIT, updateIT, deleteIT };
