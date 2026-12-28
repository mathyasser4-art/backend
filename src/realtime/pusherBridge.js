const Pusher = require('pusher');
const { env } = require('../config/env');

/**
 * Older versions of the app receive live updates through Pusher. When its keys
 * are set, updates are sent there too. Without them those versions still work:
 * they ask the server every few seconds.
 */
const { appId, key, secret, cluster } = env.pusher;
const pusher =
  appId && key && secret ? new Pusher({ appId, key, secret, cluster, useTLS: true }) : null;

const MAX_PAYLOAD_BYTES = 10 * 1024;

/** Never throws and never keeps anybody waiting: it is only a courtesy copy. */
const sendToPusher = (channel, event, data) => {
  if (!pusher) return;
  const payload = JSON.stringify(data === undefined ? {} : data);
  if (Buffer.byteLength(payload, 'utf8') > MAX_PAYLOAD_BYTES) return;
  pusher
    .trigger(channel, event, data === undefined ? {} : data)
    .catch((error) => console.error(`[pusher] '${event}' was not sent:`, error.message));
};

module.exports = { sendToPusher, isPusherOn: Boolean(pusher) };
