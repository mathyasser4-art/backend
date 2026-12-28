const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { startServer } = require('./helpers/server');
const { run } = require('../scripts/account');

let server;
before(async () => {
  server = await startServer();
});
after(() => server.stop());

test('an account is created, found by name or phone, and changed', async () => {
  const school = await run(['create', 'Tool School', '0100 000 0001', 'secret', 'School']);
  const made = await run(['create', 'Tool Kid', '01000000002', 'secret', 'Student', 'tool school']);
  assert.equal(made.school, school.id);
  assert.equal((await run(['find', 'tool KID'])).id, made.id);
  assert.equal((await run(['find', '01000000002'])).id, made.id);

  assert.equal((await run(['role', made.id, 'Teacher'])).role, 'Teacher');
  const thirtyDays = (await run(['unlock', 'Tool Kid', '30'])).gamesUntil;
  assert.ok(Math.abs(thirtyDays - Date.now() - 30 * 24 * 60 * 60 * 1000) < 60 * 1000);
  assert.equal((await run(['unlock', 'Tool Kid', 'no'])).gamesUntil, null);
});

test('a school that stops paying takes its accounts along', async () => {
  await run(['paid', 'Tool School', 'no']);
  assert.equal((await run(['find', 'Tool Kid'])).paid, false);
  await run(['paid', 'Tool School']);
  assert.equal((await run(['find', 'Tool Kid'])).paid, true);
});

test('mistakes are explained instead of guessed', async () => {
  await assert.rejects(run(['find', 'nobody here']), /No account found/);
  await assert.rejects(run(['find']), /Which account/);
  await assert.rejects(run(['role', 'Tool Kid', 'King']), /must be one of/);
  await assert.rejects(run(['unlock', 'Tool Kid', 'soon']), /number of days/);
  await assert.rejects(run(['create', 'Tool Kid', '01000000009', 'x']), /exists already/);
  await assert.rejects(run(['toString']), /Unknown command/);
});
