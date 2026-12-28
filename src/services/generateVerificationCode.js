const crypto = require('crypto');

/** Six digits that can't be guessed from earlier ones. */
const generateCode = () => String(crypto.randomInt(100000, 1000000));

module.exports = generateCode;
