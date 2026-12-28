/** Websites and apps that may talk to this server. */
const ALLOWED_ORIGINS = new Set([
  'https://abacusheroes.com',
  'https://www.abacusheroes.com',
  'https://practice-papers.com',
  'https://practicepapers.online',
  // The Android app
  'http://localhost',
  'https://localhost',
  'capacitor://localhost',
  'ionic://localhost',
  'file://',
]);

const ALLOWED_PATTERNS = [
  // The website and the admin dashboard, including their preview versions
  /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.vercel\.app$/,
  // Development on this computer, or from a phone on the same network
  /^https?:\/\/localhost(:\d+)?$/,
  /^http:\/\/127\.0\.0\.1(:\d+)?$/,
  /^http:\/\/192\.168\.\d+\.\d+(:\d+)?$/,
  /^http:\/\/10\.\d+\.\d+\.\d+(:\d+)?$/,
  /^http:\/\/172\.(1[6-9]|2\d|3[01])\.\d+\.\d+(:\d+)?$/,
  /^(capacitor|ionic|file):\/\//,
];

/** Requests without an origin come from apps and tools, not from another website. */
const isAllowedOrigin = (origin) =>
  !origin ||
  origin === 'null' ||
  ALLOWED_ORIGINS.has(origin) ||
  ALLOWED_PATTERNS.some((pattern) => pattern.test(origin));

module.exports = { isAllowedOrigin };
