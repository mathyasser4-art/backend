/** Decides whether an answer is right. The browser is never asked. */

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

const toLatinDigits = (value) =>
  value === undefined || value === null
    ? ''
    : String(value)
        .replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit)))
        .replace(/[۰-۹]/g, (digit) => String(PERSIAN_DIGITS.indexOf(digit)))
        .trim();

const normalizeText = (value) => toLatinDigits(value).toLowerCase().replace(/\s+/g, ' ').trim();

/** "05" = "5", "5.0" = "5", "1,000" = "1000", "−3" = "-3". Null when it is not a number. */
const toNumber = (value) => {
  let text = toLatinDigits(value)
    .replace(/\s/g, '')
    .replace(/[−–—]/g, '-')
    .replace(/٫/g, '.') // Arabic decimal separator
    .replace(/٬/g, ','); // Arabic thousands separator
  if (/^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) text = text.replace(/,/g, '');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
};

const isSameAnswer = (expected, given) => {
  const a = normalizeText(expected);
  const b = normalizeText(given);
  if (!a || !b) return false;
  if (a === b) return true;
  const x = toNumber(expected);
  const y = toNumber(given);
  return x !== null && y !== null && x === y;
};

/** Every answer that counts as right, whatever the question type. */
const correctAnswersOf = (question) => {
  if (question.typeOfAnswer === 'MCQ') return [question.correctAnswer].filter(Boolean);
  if (question.typeOfAnswer === 'Graph') return [question.correctPicAnswer].filter(Boolean);
  const answers = Array.isArray(question.answer) ? question.answer : [];
  return (answers.length ? answers : [question.correctAnswer]).filter(
    (answer) => normalizeText(answer) !== '',
  );
};

/** A question without a stored answer can't be won by anybody. */
const isGradable = (question) => Boolean(question) && correctAnswersOf(question).length > 0;

const isAnswerCorrect = (question, given) => {
  const [first] = correctAnswersOf(question);
  if (question.typeOfAnswer === 'MCQ') {
    return first !== undefined && normalizeText(first) === normalizeText(given);
  }
  if (question.typeOfAnswer === 'Graph') {
    return first !== undefined && String(first).trim() === String(given || '').trim();
  }
  return correctAnswersOf(question).some((answer) => isSameAnswer(answer, given));
};

/**
 * Which extra keys the on-screen keypad needs. It is worked out for the whole
 * competition, so it never gives away the answer of a single question.
 */
const keypadFor = (questions) => {
  const typed = questions
    .filter((question) => question && !['MCQ', 'Graph'].includes(question.typeOfAnswer))
    .map((question) => correctAnswersOf(question).map(toLatinDigits));
  const every = typed.flat();
  const isNumeric = (answer) => toNumber(answer) !== null;
  return {
    negative: every.some((answer) => isNumeric(answer) && toNumber(answer) < 0),
    decimal: every.some((answer) => isNumeric(answer) && /[.٫]/.test(answer)),
    fraction: every.some((answer) => /^\s*-?\d+\s*\/\s*\d+\s*$/.test(answer)),
    // At least one question can only be answered with letters
    text: typed.some(
      (answers) =>
        answers.length > 0 && answers.every((answer) => !/^[-+\d\s.,/٫٬−–—]+$/.test(answer)),
    ),
  };
};

module.exports = {
  correctAnswersOf,
  isAnswerCorrect,
  isGradable,
  isSameAnswer,
  keypadFor,
  toNumber,
};
