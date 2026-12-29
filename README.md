# Abacus Heroes – backend

The API and the live connection behind [abacusheroes.com](https://abacusheroes.com): accounts,
schools and classes, worksheets, homework, games and live competitions.

Node.js, Express, MongoDB (Mongoose) and WebSockets. The website is in its own repository,
[`frontend`](https://github.com/mathyasser4-art/frontend).

## Run it on your computer

You need Node.js 24 and a MongoDB.

```bash
npm install
cp .env.example .env      # then fill it in, see "Settings"
npm run seed:demo         # optional: demo school, teachers, students and worksheets
npm run dev               # restarts by itself when a file changes
```

The server listens on the `PORT` from `.env`. `GET /health` answers `healthy` once it has reached
the database.

| Command             | What it does                                                                |
| ------------------- | --------------------------------------------------------------------------- |
| `npm start`         | Starts the server, as in production                                         |
| `npm run dev`       | The same, with a restart after every change                                 |
| `npm test`          | Runs all tests, needs a MongoDB (see "Tests")                               |
| `npm run lint`      | Checks the code with ESLint and Prettier                                    |
| `npm run format`    | Formats the code                                                            |
| `npm run seed:demo` | Fills a local database with demo accounts, password `demo1234`              |
| `npm run account`   | Looks after single accounts, see [`scripts/account.js`](scripts/account.js) |

## Settings

All settings come from the environment; [`.env.example`](.env.example) lists every one of them.
Passwords and keys never belong into the code.

| Setting                                      | Needed | Meaning                                                             |
| -------------------------------------------- | ------ | ------------------------------------------------------------------- |
| `MONGO_CONNECTION_STRING`                    | yes    | Full address of the database, with user, password and database name |
| `TOKEN_SECRET_KEY`                           | yes    | Secret that signs the login tokens. Changing it logs everybody out  |
| `AUTH_SECRET_KEY`                            | yes    | Word the website sends in front of the token                        |
| `PORT`                                       |        | Port to listen on, 3000 if it is missing                            |
| `SALTROUNDS`                                 |        | Strength of the password encryption, 10 if it is missing            |
| `ADMIN_VIP_PIN`                              |        | PIN of the account manager (`/vip`). Closed without it              |
| `CLOUDNAME`, `CLOUDAPIKEY`, `CLOUDAPISECRET` |        | Cloudinary, for pictures in questions                               |
| `SENDEREMAIL`, `PASSWORD`                    |        | Mail account for verification and password codes                    |
| `PUSHER_*`                                   |        | Only for old app versions that do not use the live connection yet   |

The server does not start without the three needed settings, and says what is wrong with them. The
database address must contain the name of the database (`…mongodb.net/abacus?…`); without it MongoDB
would quietly use an empty one.

## Where to find what

```
app.js                    start, stop and nothing else
src/createApp.js          the web server: security, limits, routes, errors
src/routes.js             every part of the API in one list
src/config/               settings and the websites that may call the server
src/middleware/           who may do what (auth.js), limits, uploads
src/modules/<name>/       one folder for each part: routes and what they do
src/modules/competition/  live competitions, see below
src/realtime/             the live connection (WebSocket)
src/services/             rules that several parts share
DB/                       connection and data models
scripts/                  demo data and account tool
test/                     tests
```

## Live competitions

| File in `src/modules/competition` | Responsible for                                          |
| --------------------------------- | -------------------------------------------------------- |
| `competition.routes.js`           | Addresses, and who may use them                          |
| `competition.service.js`          | Creating, joining, starting, answering, ending           |
| `rules.js`, `timing.js`           | Limits, lengths, lobby and countdown times               |
| `questions.js`, `grading.js`      | The order each player sees, and checking the answers     |
| `ranking.js`, `finalize.js`       | Places, coins, and fixing the result exactly once        |
| `scheduler.js`                    | Ends competitions on time, also after a restart          |
| `presenter.js`                    | What hosts and players are allowed to see at each moment |
| `invitations.js`, `presence.js`   | Who is invited, and who is connected right now           |

What always holds:

- The server decides. Browsers send answers, never points; right answers leave the server only after
  the end.
- Players are ranked by correct answers, then by time. Times are checked against the server's clock.
- A competition ends when everybody has handed in, when the time is up, or when the host ends it –
  whether or not somebody is looking.
- The result is written once and stays the same when a question is changed or deleted later.

### Live connection

Browsers open one WebSocket at `/live`. Messages are small JSON objects:

| From the browser             | Meaning                                                                    |
| ---------------------------- | -------------------------------------------------------------------------- |
| `{ t: 'hello', token }`      | Who I am. The answer brings the time of the server                         |
| `{ t: 'sub', ch }`           | Follow a channel, if this account may. `unsub` leaves it                   |
| `{ t: 'pub', ch, ev, data }` | Pass something on to the others in a game room                             |
| `{ t: 'room', game }`        | Ask for a free room number for a game                                      |
| `{ t: 'ping' }`              | Still there? The answer brings the time of the server, to keep clocks even |

The channels are `me` (invitations), `competition-<id>` (players), `competition-<id>-host` (the
teacher's view) and game rooms such as `mathracer-<code>`. The details are in
[`src/realtime/hub.js`](src/realtime/hub.js).

## Tests

```bash
docker run -d -p 27017:27017 mongo:7      # if there is no MongoDB on this computer
npm test
```

`TEST_MONGO_URL` points the tests to another MongoDB. Each test file makes a database of its own
and deletes it afterwards. GitHub runs the same checks on every push.

## Going live

Railway builds every push to the branch `main`, with the Node.js version from `package.json`, and
starts it with the command in the [`Procfile`](Procfile). Release the backend before the website when
a change needs both.

These settings belong to the service in Railway:

| Setting                                        | Value          | Why                                                                            |
| ---------------------------------------------- | -------------- | ------------------------------------------------------------------------------ |
| Variables                                      | see "Settings" | The three needed ones, and the optional ones in use                            |
| Settings → Deploy → Healthcheck Path           | `/health`      | The running version stays online until the new one has reached the database    |
| Variable `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` | `15`           | Time the old version gets to finish what it is doing. Without it there is none |

[`railway.json`](railway.json) sets the health check as well, but Railway stops reading that file on
1 January 2027. It can go once the setting above is in place.
