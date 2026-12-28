/**
 * Mixes the choices of "choose the answer" and "choose the graph" questions so
 * the correct one is spread evenly over A, B, C and D, never three times in a
 * row in the same place, and never three questions in a row with one answer.
 */
const MAX_CHOICES = 4;

const clean = (value) => String(value !== undefined && value !== null ? value : '').trim();

/** Which fields hold the choices and the correct one, for each question type. */
const FIELDS = {
  MCQ: { choices: 'wrongAnswer', correct: 'correctAnswer' },
  Graph: { choices: 'wrongPicAnswer', correct: 'correctPicAnswer' },
};

const answerOf = (question) => {
  const fields = FIELDS[question.typeOfAnswer];
  return clean(fields ? question[fields.correct] : question.answer && question.answer[0]);
};

/** Swaps questions around until no answer appears three times in a row, where possible. */
const separateRepeatedAnswers = (questions) => {
  const swap = (a, b) => {
    [questions[a], questions[b]] = [questions[b], questions[a]];
  };
  for (let pass = 0, changed = true; changed && pass < 5; pass++) {
    changed = false;
    for (let i = 0; i + 2 < questions.length; i++) {
      const answer = answerOf(questions[i]);
      const isStreak =
        answer && answer === answerOf(questions[i + 1]) && answer === answerOf(questions[i + 2]);
      if (!isStreak) continue;
      const isDifferent = (question) => answerOf(question) && answerOf(question) !== answer;
      let other = questions.findIndex((question, index) => index > i + 2 && isDifferent(question));
      if (other === -1) {
        other = questions.findIndex((question, index) => index < i && isDifferent(question));
      }
      if (other !== -1) {
        swap(i + 2, other);
        changed = true;
      }
    }
  }
};

/**
 * @param {Array} questions  Mongoose documents or plain objects (never modified)
 * @param {object} [options]
 * @param {boolean} [options.sanitize]  remove the correct answer from the result
 * @param {() => number} [options.random]  source of randomness
 */
function shuffleAndBalanceMCQ(questions, { sanitize = false, random = Math.random } = {}) {
  if (!Array.isArray(questions) || questions.length === 0) return questions;

  const result = questions.map((question) =>
    typeof question.toObject === 'function' ? question.toObject() : { ...question },
  );
  separateRepeatedAnswers(result);

  let previousPlace = -1;
  let placeBefore = -1;
  result.forEach((question) => {
    const fields = FIELDS[question.typeOfAnswer];
    if (!fields) {
      if (sanitize) delete question.answer;
      return;
    }
    if (!Array.isArray(question[fields.choices])) return;

    const correct = clean(question[fields.correct]);
    const wrong = [...new Set(question[fields.choices].map(clean))].filter(
      (choice) => choice !== correct,
    );
    if (!correct) {
      // The answer was already removed: just mix what is there
      question[fields.choices] = [...question[fields.choices]].sort(() => random() - 0.5);
      return;
    }

    const choices = wrong.slice(0, MAX_CHOICES - 1);
    let places = Array.from({ length: choices.length + 1 }, (_, index) => index);
    if (previousPlace !== -1 && previousPlace === placeBefore && places.length > 1) {
      places = places.filter((place) => place !== previousPlace);
    }
    const place = places[Math.floor(random() * places.length)];
    choices.splice(place, 0, question[fields.correct]);
    question[fields.choices] = choices;
    placeBefore = previousPlace;
    previousPlace = place;

    if (sanitize) delete question[fields.correct];
  });
  return result;
}

module.exports = { shuffleAndBalanceMCQ };
