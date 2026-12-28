const mongoose = require('mongoose');

const RETRY_MS = 5000;

const connectOnce = (url) =>
  mongoose.connect(url, {
    maxPoolSize: 100,
    minPoolSize: 10,
    serverSelectionTimeoutMS: 5000,
    socketTimeoutMS: 45000,
  });

/**
 * Connects to the database and keeps trying until it answers. Until then
 * /health reports the server as not ready, so the host keeps the previous
 * version online instead of switching to one that has no database.
 */
const connectDatabase = async (url) => {
  for (;;) {
    try {
      await connectOnce(url);
      console.log('[db] connected');
      return mongoose.connection;
    } catch (error) {
      // The message can contain the address, never the password
      console.error(`[db] connection failed (${error.name}), retrying in ${RETRY_MS / 1000}s`);
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }
};

module.exports = connectDatabase;
