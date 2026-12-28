/** An error whose message is meant for the person using the site. */
class CompetitionError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const notFound = () => new CompetitionError(404, 'Competition not found', 'NOT_FOUND');
const notHost = (action) =>
  new CompetitionError(403, `Only the host teacher can ${action}`, 'NOT_HOST');

module.exports = { CompetitionError, notFound, notHost };
