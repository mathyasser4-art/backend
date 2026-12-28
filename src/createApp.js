const compression = require('compression');
const cors = require('cors');
const express = require('express');
const mongoose = require('mongoose');
const { isAllowedOrigin } = require('./config/origins');
const rateLimits = require('./middleware/rateLimits');
const routers = require('./routes');

const DB_STATES = ['disconnected', 'connected', 'connecting', 'disconnecting'];

const corsOptions = {
  origin(origin, callback) {
    if (isAllowedOrigin(origin)) return callback(null, true);
    console.log('Blocked by CORS:', origin);
    return callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'auth-token', 'authrization'],
  // Browsers ask before almost every call; let them remember the answer
  maxAge: 24 * 60 * 60,
};

/** The host switches to a new version only once this answers 200. */
const health = (req, res) => {
  const state = DB_STATES[mongoose.connection.readyState];
  const isHealthy = state === 'connected';
  res.status(isHealthy ? 200 : 503).json({
    status: isHealthy ? 'healthy' : 'unhealthy',
    database: state,
    timestamp: new Date().toISOString(),
  });
};

// eslint-disable-next-line no-unused-vars -- Express recognises it by its four arguments
const onError = (error, req, res, next) => {
  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'The request could not be read' });
  }
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ message: 'The request is too large' });
  }
  console.error(`[http] ${req.method} ${req.path} failed:`, error);
  return res.status(error.status || 500).json({ message: error.message || 'Unexpected error' });
};

/** The web server, not listening yet, so tests can use it too. */
const createApp = () => {
  const app = express();
  app.disable('x-powered-by');
  // One proxy (the host's) stands in front: without this every visitor would
  // seem to come from the same address and share one allowance
  app.set('trust proxy', 1);

  app.get('/health', health);
  app.get('/', (req, res) => res.send('Abacus Heroes API'));

  app.use(cors(corsOptions));
  app.use(compression());
  app.use(rateLimits.general, rateLimits.competitionPlay);
  app.use(express.json());
  app.use(routers);
  app.use((req, res) => res.status(404).json({ message: 'Not found' }));
  app.use(onError);
  return app;
};

module.exports = createApp;
