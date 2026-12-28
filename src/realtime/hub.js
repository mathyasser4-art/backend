const { WebSocketServer, WebSocket } = require('ws');

/**
 * The live connection between the server and the browsers.
 *
 * Every open page keeps one WebSocket. Over it a page subscribes to channels
 * ("competition-<id>", "mathracer-7") and receives what is published there.
 * Messages are small JSON objects; `t` says what they are:
 *
 *   browser → server   hello {token}         say who I am (optional for guests)
 *                      sub / unsub {ch}      follow or leave a channel
 *                      pub {ch, ev, data}    speak in a game room I follow
 *                      room {game}           ask for a free game room number
 *                      ping                  keep-alive and clock check
 *   server → browser   hello, sub, room, pong   answers to the above
 *                      ev {ch, ev, data}     something happened in a channel
 *                                            (ch "me" = sent to this user only)
 *
 * Everything lives in memory of a single server process. A page that loses the
 * connection reconnects by itself and re-reads the state over HTTP, so a
 * restart never loses anything.
 */

const HEARTBEAT_MS = 25 * 1000;
const HELLO_TIMEOUT_MS = 15 * 1000;
const MAX_MESSAGE_BYTES = 64 * 1024;
const MAX_CHANNELS_PER_CLIENT = 20;
const MAX_BUFFERED_BYTES = 1024 * 1024;
// Messages a browser may send: a short burst, then this many per second
const RATE_PER_SECOND = 30;
const RATE_BURST = 90;

const CHANNEL_PATTERN = /^[A-Za-z0-9_\-=@,.;]{1,170}$/;
const EVENT_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

/** Rooms where the players talk to each other through the server. */
const RELAY_CHANNEL_PATTERN = /^(mathracer|tanks|herotalk)-[A-Za-z0-9_\-=@,.;]{1,150}$/;
const ROOM_GAMES = ['mathracer', 'tanks'];

const isRelayChannel = (channel) => RELAY_CHANNEL_PATTERN.test(channel);

/**
 * @param {object} options
 * @param {(token: string) => Promise<{id: string, name: string, role: string}|null>} options.identify
 * @param {(user: object|null, channel: string) => Promise<boolean>} options.mayFollow
 * @param {(origin: string|undefined) => boolean} [options.isAllowedOrigin]
 * @param {(change: {channel: string, userId: string, online: boolean}) => void} [options.onPresence]
 */
const createHub = ({
  identify,
  mayFollow,
  isAllowedOrigin = () => true,
  onPresence = () => {},
}) => {
  const channels = new Map(); // channel name → Set of clients
  const users = new Map(); // user id → Set of clients
  let wss = null;
  let heartbeat = null;

  const sendRaw = (client, text) => {
    const { socket } = client;
    if (socket.readyState !== WebSocket.OPEN) return;
    // A phone that stopped reading must not pile up messages in memory
    if (socket.bufferedAmount > MAX_BUFFERED_BYTES) return socket.terminate();
    socket.send(text);
  };
  const send = (client, message) => sendRaw(client, JSON.stringify(message));

  const addTo = (map, key, client) => {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(client);
  };
  const removeFrom = (map, key, client) => {
    const set = map.get(key);
    if (!set) return;
    set.delete(client);
    if (set.size === 0) map.delete(key);
  };

  const isUserIn = (channel, userId) => {
    const members = channels.get(channel);
    if (!members) return false;
    for (const client of members) if (client.user && client.user.id === String(userId)) return true;
    return false;
  };

  const follow = (client, channel) => {
    if (client.channels.has(channel)) return;
    const wasOnline = client.user ? isUserIn(channel, client.user.id) : true;
    client.channels.add(channel);
    addTo(channels, channel, client);
    if (!wasOnline) onPresence({ channel, userId: client.user.id, online: true });
  };

  const leave = (client, channel) => {
    if (!client.channels.delete(channel)) return;
    removeFrom(channels, channel, client);
    if (client.user && !isUserIn(channel, client.user.id)) {
      onPresence({ channel, userId: client.user.id, online: false });
    }
  };

  const drop = (client) => {
    clearTimeout(client.helloTimer);
    [...client.channels].forEach((channel) => leave(client, channel));
    if (client.user) removeFrom(users, client.user.id, client);
  };

  const withinRate = (client) => {
    const now = Date.now();
    client.budget = Math.min(
      RATE_BURST,
      client.budget + ((now - client.budgetAt) / 1000) * RATE_PER_SECOND,
    );
    client.budgetAt = now;
    if (client.budget < 1) return false;
    client.budget -= 1;
    return true;
  };

  /** A room number nobody is using: one digit while possible, so children can type it. */
  const freeRoom = (game) => {
    const isFree = (code) => !channels.has(`${game}-${code}`);
    for (const [from, to] of [
      [1, 9],
      [10, 99],
      [100, 999],
    ]) {
      const codes = [];
      for (let code = from; code <= to; code++) if (isFree(code)) codes.push(code);
      if (codes.length) return String(codes[Math.floor(Math.random() * codes.length)]);
    }
    return null;
  };

  const handlers = {
    async hello(client, { token }) {
      clearTimeout(client.helloTimer);
      const user = typeof token === 'string' && token ? await identify(token) : null;
      if (client.socket.readyState !== WebSocket.OPEN) return;
      if (client.user) removeFrom(users, client.user.id, client);
      client.user = user ? { ...user, id: String(user.id) } : null;
      if (client.user) addTo(users, client.user.id, client);
      send(client, { t: 'hello', userId: client.user ? client.user.id : null, now: Date.now() });
    },

    async sub(client, { ch }) {
      const refuse = () => send(client, { t: 'sub', ch, ok: false });
      if (typeof ch !== 'string' || !CHANNEL_PATTERN.test(ch)) return refuse();
      if (client.channels.size >= MAX_CHANNELS_PER_CLIENT) return refuse();
      if (!isRelayChannel(ch) && !(await mayFollow(client.user, ch))) return refuse();
      if (client.socket.readyState !== WebSocket.OPEN) return undefined;
      const others = channels.has(ch) ? channels.get(ch).size : 0;
      follow(client, ch);
      return send(client, { t: 'sub', ch, ok: true, others });
    },

    unsub(client, { ch }) {
      leave(client, ch);
    },

    pub(client, { ch, ev, data }) {
      if (!client.channels.has(ch) || !isRelayChannel(ch)) return;
      if (typeof ev !== 'string' || !EVENT_PATTERN.test(ev)) return;
      publish(ch, ev, data, { except: client });
    },

    room(client, { game }) {
      const code = ROOM_GAMES.includes(game) ? freeRoom(game) : null;
      // Followed right away, so two hosts asking together never get the same number
      if (code) follow(client, `${game}-${code}`);
      send(client, { t: 'room', game, code });
    },

    ping(client) {
      send(client, { t: 'pong', now: Date.now() });
    },
  };

  const onMessage = async (client, raw) => {
    if (!withinRate(client)) return;
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const isKnown =
      message && Object.prototype.hasOwnProperty.call(handlers, message.t) && handlers[message.t];
    if (!isKnown) return;
    try {
      await isKnown(client, message);
    } catch (error) {
      console.error(`[live] '${message.t}' failed:`, error.message);
    }
  };

  const onConnection = (socket) => {
    const client = {
      socket,
      user: null,
      channels: new Set(),
      alive: true,
      budget: RATE_BURST,
      budgetAt: Date.now(),
      queue: Promise.resolve(),
    };
    client.helloTimer = setTimeout(() => socket.terminate(), HELLO_TIMEOUT_MS);
    socket.on('pong', () => {
      client.alive = true;
    });
    socket.on('message', (raw) => {
      client.alive = true;
      // One at a time and in order: "hello" must be done before the first "sub"
      client.queue = client.queue.then(() => onMessage(client, raw));
    });
    socket.on('close', () => drop(client));
    socket.on('error', () => socket.terminate());
    socket.liveClient = client;
  };

  /** Starts listening for live connections on an HTTP server. */
  const attach = (server, { path = '/live' } = {}) => {
    wss = new WebSocketServer({
      server,
      path,
      maxPayload: MAX_MESSAGE_BYTES,
      verifyClient: ({ origin }) => isAllowedOrigin(origin),
    });
    wss.on('connection', onConnection);
    wss.on('error', (error) => console.error('[live] server error:', error.message));
    heartbeat = setInterval(() => {
      wss.clients.forEach((socket) => {
        const client = socket.liveClient;
        if (!client) return;
        if (!client.alive) return socket.terminate();
        client.alive = false;
        return socket.ping();
      });
    }, HEARTBEAT_MS);
    heartbeat.unref();
  };

  function publish(channel, event, data, { except = null } = {}) {
    const members = channels.get(channel);
    if (!members) return 0;
    const text = JSON.stringify({ t: 'ev', ch: channel, ev: event, data });
    let count = 0;
    members.forEach((client) => {
      if (client === except) return;
      sendRaw(client, text);
      count++;
    });
    return count;
  }

  /** Sends to every open page of the given users. */
  const publishToUsers = (userIds, event, data) => {
    const text = JSON.stringify({ t: 'ev', ch: 'me', ev: event, data });
    let count = 0;
    new Set([...userIds].map(String)).forEach((userId) => {
      (users.get(userId) || []).forEach((client) => {
        sendRaw(client, text);
        count++;
      });
    });
    return count;
  };

  const close = () => {
    clearInterval(heartbeat);
    if (!wss) return;
    wss.clients.forEach((socket) => socket.terminate());
    wss.close();
    wss = null;
  };

  return {
    attach,
    close,
    publish,
    publishToUsers,
    isUserIn,
    /** Ids of the connected users, optionally only those with one of the given roles. */
    onlineUserIds: (role) =>
      [...users.entries()]
        .filter(([, clients]) => !role || [...clients].some((client) => client.user.role === role))
        .map(([id]) => id),
    stats: () => ({
      connections: wss ? wss.clients.size : 0,
      users: users.size,
      channels: channels.size,
    }),
  };
};

module.exports = { createHub, isRelayChannel, EVENT_PATTERN };
