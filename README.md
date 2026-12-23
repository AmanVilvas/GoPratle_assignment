# Pairline: one-to-one video calls

Create a meeting, send the link, talk and chat. Built to stay usable when things go wrong.

**Live:** https://web-three-self-76.vercel.app (API: Render free tier, so the first request can take about a minute)

## Features
- Invite links, two seats per room, "room is full" for a third person
- Audio/video with mute, camera, leave, and "End for everyone" (meeting creator)
- Chat saved in MongoDB and restored after a refresh
- Recovery from page refresh, network drops and server restarts
- Joining still works with a blocked or missing camera/microphone

## Architecture

```
 Browser A  <====== audio/video (WebRTC, direct or via TURN) ======>  Browser B
     |                                                                    |
     +---- REST + Socket.IO ---->  Express API  <---- REST + Socket.IO ---+
              (Next.js on Vercel)    (Render)
                                        |
                                     MongoDB (meetings, participants, messages)
```

| Folder | What is in it |
| --- | --- |
| `server/src/meetings.ts` | Meetings, seats, tokens |
| `server/src/realtime.ts` | Presence, signaling relay, chat |
| `server/src/app.ts` | REST routes, validation, rate limit |
| `web/lib/call.ts` | The WebRTC connection and all recovery logic |
| `web/components/` | Pre-join, call room, chat |
| `e2e/` | Two real browsers making a call |

### API
| Method and path | Purpose |
| --- | --- |
| `POST /api/meetings` | Create a meeting; returns `code`, `hostKey` |
| `GET /api/meetings/:code` | Status and whether it is full |
| `POST /api/meetings/:code/participants` | Take or retake a seat; returns `token`, ICE servers |
| `GET /api/meetings/:code/messages` | Chat history (Bearer token) |
| `POST /api/meetings/:code/end` | End for everyone (host token) |

Errors are `{ "error": code }`: `invalid` 400, `unauthorized` 401, `forbidden` 403, `not_found` 404, `room_full` 409, `ended` 410.

## Decisions
- **Direct WebRTC, not a hosted SFU.** For two people, media can go browser to browser, and the recovery
  behaviour is in this repo where it can be read and explained. The cost: no server-side media, so
  recording or transcription would need more work (below).
- **One side makes offers.** The server marks one participant as initiator, so two offers can never collide.
- **Rebuild or restart.** Each page load has an `instanceId`. A new one (refresh) builds a new
  `RTCPeerConnection`. The same one (network blip) keeps it and restarts ICE, retrying until connected.
- **Atomic seats.** One MongoDB update claims a seat only while fewer than two are taken, so
  simultaneous joins cannot both get the last one.
- **Seat held 30 seconds** after a drop, pruned on the next join rather than by timers, so it survives restarts.
- **Tokens, not accounts.** A random token per participant (stored hashed) authorizes the socket, history and ending.
- **Idempotent chat.** Each message carries a client id with a unique index, so retries store it once.

| Problem | What happens |
| --- | --- |
| Refresh | Rejoin screen, same seat, history restored |
| Network blip | "Reconnecting…", ICE restart every few seconds |
| Server restart | Media keeps flowing; sockets reconnect on their own |
| Same seat in a second tab | The older tab is told and stops |
| Camera/mic blocked | Join with what works, or chat only |
| Wrong or ended link | Clear message |

## Run locally
Needs Node 22+ and MongoDB.

```bash
cd server && npm install && npm run dev      # http://localhost:4000
cd web && npm install && npm run dev         # http://localhost:3000
```

## Tests
```bash
cd server && npm test          # API, seats, signaling, chat (in-memory MongoDB)
cd server && npm run build
cd web && npm install
cd e2e && npm install && npm test   # needs Google Chrome
```
Set `MONGOMS_SYSTEM_BINARY` to a local `mongod` to skip the MongoDB download.

## Deploy
1. **MongoDB Atlas:** create a free cluster and a database user, allow access from anywhere
   (Render's free tier has no fixed IP), copy the connection string and add `/video-call` as the database.
2. **TURN:** create a credential at a provider such as Metered and put it in `ICE_SERVERS`
   (format in `server/.env.example`). Without TURN, calls between some networks will not connect.
3. **Render:** New > Blueprint, pick this repo, set `MONGODB_URI`, `CLIENT_ORIGIN`, `ICE_SERVERS`.
4. **Vercel:** import the repo, set Root Directory to `web`, set `NEXT_PUBLIC_API_URL` to the Render URL.
5. Set Render's `CLIENT_ORIGIN` to the Vercel URL (no trailing slash) and redeploy.

Render's free service sleeps after 15 idle minutes and takes about a minute to wake. Open the site
a couple of minutes before a call.

## Limits
- One API instance (presence is in memory).
- Anyone with the link can take a free seat; there are no accounts or waiting room.
- "Stop camera" sends black frames; the camera light can stay on.
- Closing a tab (not Leave) holds the seat for 30 seconds.

## Scaling and next features

**Scaling calls.** Add the Socket.IO Redis adapter, move presence to Redis, and run several API
instances. Media is peer to peer, so the server cost is mostly signaling; TURN bandwidth is the
cost that grows. Group calls would need an SFU (LiveKit, mediasoup).

**AI transcription and summaries.** The server never sees media today. Move calls through an SFU
(or have each browser upload audio chunks), with consent shown to both people. A worker sends audio to
speech-to-text, keeps speaker labels from the separate tracks, and on meeting end queues a job that
asks an LLM for a summary and action items. Store transcripts per meeting with their own retention.

**Temporary recordings with auto-deletion.** SFU egress writes to object storage (S3) under
`recordings/{meetingCode}/`. A bucket lifecycle rule deletes files after N days; a MongoDB TTL index on
`expiresAt` removes the metadata. Serve them with short-lived signed URLs, and show a recording indicator.

**Monitoring for contact-detail sharing.** Check chat on the server before saving: patterns for phone
numbers, emails, handles and links, including spelled-out forms. Run the same check on transcript
segments, with an asynchronous classifier for disguised cases. Start by flagging for review rather than
blocking, keep an audit record, and tell users that calls are monitored.
