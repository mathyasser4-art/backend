const schoolSubjectModel = require('../../../../DB/models/schoolSubject.model');
const handle = require('../../../middleware/handle');
const { schoolOf } = require('../../../services/schoolAccounts');

/** The subjects ("skill trees") a school gives its teachers. */

const ofSchool = (req) => ({ school: schoolOf(req.userData) });

const sendList = async (req, res) => {
  res.json({ message: 'success', allSubject: await schoolSubjectModel.find(ofSchool(req)) });
};

const getSchoolSubject = handle(async (req, res) => {
  if (await schoolSubjectModel.exists(ofSchool(req))) return sendList(req, res);
  return res.json({ message: 'There is no any subject yet.' });
});

const addSchoolSubject = handle(async (req, res) => {
  const { schoolSubjectName } = req.body;
  if (await schoolSubjectModel.exists({ ...ofSchool(req), schoolSubjectName })) {
    return res.json({ message: 'This subject has been added before' });
  }
  await schoolSubjectModel.create({ ...ofSchool(req), schoolSubjectName });
  return sendList(req, res);
});

const updateSchoolSubject = handle(async (req, res) => {
  const { schoolSubjectName } = req.body;
  const updated = await schoolSubjectModel.findOneAndUpdate(
    { ...ofSchool(req), _id: req.params.subjectID },
    { schoolSubjectName },
    { runValidators: true },
  );
  if (!updated) return res.json({ message: 'There is no subject with this id' });
  return sendList(req, res);
});

const removeSchoolSubject = handle(async (req, res) => {
  const removed = await schoolSubjectModel.findOneAndDelete({
    ...ofSchool(req),
    _id: req.params.subjectID,
  });
  if (!removed) return res.json({ message: 'There is no subject with this id' });
  return sendList(req, res);
});

module.exports = { addSchoolSubject, updateSchoolSubject, removeSchoolSubject, getSchoolSubject };
