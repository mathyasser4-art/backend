/** Wraps a route: an unexpected error becomes an answer, never a request without one. */
const handle = (action) => async (req, res) => {
  try {
    await action(req, res);
  } catch (error) {
    console.error(`[api] ${req.method} ${req.path} failed:`, error.message);
    if (!res.headersSent) res.status(502).json({ message: error.message });
  }
};

module.exports = handle;
