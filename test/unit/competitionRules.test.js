const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

process.env.TOKEN_SECRET_KEY = 'test-secret';
const {
  isAnswerCorrect,
  isGradable,
  isSameAnswer,
  keypadFor,
} = require('../../src/modules/competition/grading');
const { rankPlayers } = require('../../src/modules/competition/ranking');
const { clockOf, parseTimer } = require('../../src/modules/competition/timing');
const { shuffleAndBalanceMCQ } = require('../../src/services/mcqShuffle.service');
const { seededRandom, shuffled } = require('../../src/utils/seededRandom');

describe('marking', () => {
  it('accepts the same number written in another way', () => {
    [
      ['5', '05'],
      ['5', '5.0'],
      ['1000', '1,000'],
      ['1,000', '1000'],
      ['-3', '−3'],
      ['25', '٢٥'],
      ['2.5', '٢٫٥'],
      ['7', ' 7 '],
      ['Seven', 'seven'],
    ].forEach(([expected, given]) =>
      assert.ok(isSameAnswer(expected, given), `${expected} ${given}`),
    );
  });

  it('does not accept anything else', () => {
    [
      ['5', '50'],
      ['5', '-5'],
      ['5', ''],
      ['5', null],
      ['12', '1 3'],
      ['1000', '1,00'],
      ['', ''],
    ].forEach(([expected, given]) =>
      assert.ok(!isSameAnswer(expected, given), `${expected} ${given}`),
    );
  });

  it('knows every question type', () => {
    assert.ok(isAnswerCorrect({ typeOfAnswer: 'Essay', answer: ['4', 'four'] }, 'FOUR'));
    assert.ok(isAnswerCorrect({ typeOfAnswer: 'MCQ', correctAnswer: ' 8 ' }, '8'));
    assert.ok(!isAnswerCorrect({ typeOfAnswer: 'MCQ', correctAnswer: '8' }, '9'));
    assert.ok(isAnswerCorrect({ typeOfAnswer: 'Graph', correctPicAnswer: 'a.png' }, 'a.png'));
    assert.ok(!isGradable({ typeOfAnswer: 'MCQ' }));
    assert.ok(!isGradable({ typeOfAnswer: 'Essay', answer: ['', ' '] }));
    assert.ok(!isAnswerCorrect({ typeOfAnswer: 'MCQ' }, 'undefined'));
  });

  it('tells the keypad which keys the competition needs', () => {
    const essay = (...answer) => ({ typeOfAnswer: 'Essay', answer });
    const plain = { negative: false, decimal: false, fraction: false, text: false };
    assert.deepEqual(keypadFor([essay('5'), essay('1,000')]), plain);
    assert.deepEqual(keypadFor([essay('-5'), essay('2.5')]), {
      ...plain,
      negative: true,
      decimal: true,
    });
    assert.deepEqual(keypadFor([essay('1/2')]), { ...plain, fraction: true });
    assert.deepEqual(keypadFor([essay('five')]), { ...plain, text: true });
    assert.deepEqual(keypadFor([essay('5', 'five')]), plain, 'digits are enough');
    assert.deepEqual(keypadFor([{ typeOfAnswer: 'MCQ', correctAnswer: 'x' }]), plain);
  });
});

describe('ranking', () => {
  const at = (seconds) => new Date(Date.UTC(2030, 0, 1, 0, 0, seconds));
  const order = (...players) => rankPlayers(players).map((player) => player.name);

  it('follows the rules one after the other', () => {
    assert.deepEqual(
      order(
        { name: 'slow', score: 5, finishedAt: at(50) },
        { name: 'never handed in', score: 5 },
        { name: 'fast', score: 5, finishedAt: at(20) },
        { name: 'best', score: 6, finishedAt: at(59) },
      ),
      ['best', 'fast', 'slow', 'never handed in'],
    );
    const same = { score: 5, finishedAt: at(60) };
    assert.deepEqual(
      order(
        { name: 'more mistakes', ...same, wrongAnswers: 2, totalAnswered: 7 },
        { name: 'later', ...same, wrongAnswers: 1, totalAnswered: 6, scoredAt: at(50) },
        { name: 'sooner', ...same, wrongAnswers: 1, totalAnswered: 6, scoredAt: at(40) },
      ),
      ['sooner', 'later', 'more mistakes'],
    );
  });

  it('never leaves the order to chance', () => {
    const twins = Array.from({ length: 6 }, (_, i) => ({
      name: i,
      score: 1,
      joinedAt: at(10 - i),
    }));
    assert.deepEqual(order(...twins), [5, 4, 3, 2, 1, 0]);
  });
});

describe('clock', () => {
  it('counts from the start, not from the countdown before it', () => {
    const startedAt = new Date(100000);
    const competition = { status: 'active', timer: 60, startedAt };
    assert.equal(clockOf(competition, 98000).remainingSeconds, 60);
    assert.equal(clockOf(competition, 130500).remainingSeconds, 30);
    assert.equal(clockOf(competition, 999999).remainingSeconds, 0);
    assert.equal(clockOf({ ...competition, status: 'finished' }, 130000).remainingSeconds, 0);
    assert.equal(clockOf({ status: 'lobby', timer: 60 }, 1).deadline, null);
  });

  it('reads small numbers as minutes', () => {
    assert.deepEqual([2, 15, 16, 61, undefined, -4].map(parseTimer), [120, 900, 60, 61, 300, 60]);
  });
});

describe('choices', () => {
  const mcq = (id, correctAnswer, wrongAnswer = ['a', 'b', 'c']) => ({
    _id: id,
    typeOfAnswer: 'MCQ',
    correctAnswer,
    wrongAnswer,
  });

  it('never put the right answer three times in a row in the same place', () => {
    const questions = Array.from({ length: 60 }, (_, i) => mcq(i, `right ${i}`));
    for (let round = 0; round < 20; round++) {
      const places = shuffleAndBalanceMCQ(questions).map((question) =>
        question.wrongAnswer.indexOf(question.correctAnswer),
      );
      places.forEach((place, i) => {
        assert.ok(place >= 0);
        assert.ok(i < 2 || place !== places[i - 1] || place !== places[i - 2]);
      });
      assert.equal(new Set(places).size, 4, 'all four places are used');
    }
  });

  it('contain the right answer once and at most four in total', () => {
    const [question] = shuffleAndBalanceMCQ([mcq(1, '7', ['7', '1', '2', '3', '4', ' 1 '])]);
    assert.equal(question.wrongAnswer.length, 4);
    assert.equal(question.wrongAnswer.filter((choice) => choice === '7').length, 1);
  });

  it('do not give the answer away', () => {
    const cleaned = shuffleAndBalanceMCQ(
      [
        mcq(1, '7'),
        { _id: 2, typeOfAnswer: 'Essay', answer: ['1'] },
        { _id: 3, typeOfAnswer: 'Graph', correctPicAnswer: 'x', wrongPicAnswer: ['y'] },
      ],
      { sanitize: true },
    );
    cleaned.forEach((question) => {
      assert.equal(question.correctAnswer, undefined);
      assert.equal(question.answer, undefined);
      assert.equal(question.correctPicAnswer, undefined);
    });
  });

  it('separate three questions with the same answer, and leave the originals alone', () => {
    const questions = ['5', '5', '5', '6', '7'].map((answer, i) => mcq(i, answer));
    const before = JSON.stringify(questions);
    const answers = shuffleAndBalanceMCQ(questions).map((question) => question.correctAnswer);
    answers.forEach((answer, i) =>
      assert.ok(i < 2 || answer !== answers[i - 1] || answer !== answers[i - 2]),
    );
    assert.equal(JSON.stringify(questions), before);
  });
});

describe('repeatable randomness', () => {
  it('gives the same order for the same seed only', () => {
    const list = Array.from({ length: 30 }, (_, i) => i);
    const once = shuffled(list, seededRandom('a'));
    assert.deepEqual(shuffled(list, seededRandom('a')), once);
    assert.notDeepEqual(shuffled(list, seededRandom('b')), once);
    assert.deepEqual(
      [...once].sort((a, b) => a - b),
      list,
    );
  });

  it('is spread evenly', () => {
    const random = seededRandom('even');
    const counts = [0, 0, 0, 0];
    for (let i = 0; i < 40000; i++) counts[Math.floor(random() * 4)]++;
    counts.forEach((count) => assert.ok(count > 9500 && count < 10500, String(counts)));
  });
});
