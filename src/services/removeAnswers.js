const cloudinary = require('cloudinary').v2;
const answerModel = require('../../DB/models/answer.model');
const cloudinaryConfig = require('./cloudinary');

cloudinaryConfig();

/** Deletes homework answers together with the photos of the working. */
const removeAnswers = async (query) => {
  const answers = await answerModel.find(query).select('questions.stepPicture').lean();
  const pictures = answers
    .flatMap((answer) => answer.questions || [])
    .map((question) => question.stepPicture?.public_id)
    .filter(Boolean);
  for (const picture of pictures) {
    try {
      await cloudinary.uploader.destroy(picture);
    } catch (error) {
      // A picture that stays behind must not stop the deletion
      console.error('[answers] a picture was not deleted:', error.message);
    }
  }
  await answerModel.deleteMany(query);
};

module.exports = { removeAnswers };
