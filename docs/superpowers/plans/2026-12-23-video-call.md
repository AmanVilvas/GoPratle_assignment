# 1:1 Video Call Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:executing-plans (inline).

**Goal:** Reliable 1:1 video calls with invite links, chat history and recovery.
**Architecture:** Express + Socket.IO server owns meetings, seats, chat and signaling; MongoDB
persists; a Next.js client runs one RTCPeerConnection per call.
**Tech Stack:** TypeScript, Express, Socket.IO, Mongoose, zod, Next.js (App Router), Vitest, Playwright.
**Spec:** docs/superpowers/specs/2026-12-23-video-call-design.md

## Global Constraints
- Max 2 participants; seat grace 30 000 ms; chat text 1-1000 chars; name 1-40 chars.
- Errors are `{ error: code }`: not_found 404, ended 410, room_full 409, unauthorized 401, forbidden 403, invalid 400.
- No Claude co-author line in commits.

## Review Focus
- Two people click Join for the last seat at once: exactly one gets it (Task 1 test).
- Refresh mid-call when the room is "full": same token gets the same seat back (Task 1 test).
- Same seat opened twice: old socket is told `session:replaced`, not silently dropped (Task 2 test).
- Chat resent after a reconnect: stored once (Task 2 test).
- Server restart mid-call: nobody is locked out by stale "online" flags (Task 1 test).

## Task 1: REST API and data layer
Files: `server/src/{config,app,index}.ts`, `server/src/models.ts`, `server/src/meetings.ts`; test `server/test/api.test.ts`.
Produces:
- `createMeeting(): Promise<{code, hostKey}>`
- `joinMeeting(code, {name, token?, hostKey?}): Promise<{participantId, token, role}>`
- `authenticate(code, token): Promise<Participant>`
- `releaseSeat(code, participantId)`, `resetPresence()`
- `GET /health`, `POST /api/meetings`, `GET /api/meetings/:code`, `POST /api/meetings/:code/participants`
  (adds `iceServers`), `GET /api/meetings/:code/messages` (Bearer), `POST /api/meetings/:code/end` (Bearer, host).
- [ ] Failing tests for each route, error code and Review Focus lines 1, 2, 5
- [ ] Implement, run `npm test`, commit

## Task 2: Signaling, presence and chat over Socket.IO
Files: `server/src/realtime.ts`; test `server/test/realtime.test.ts`.
Handshake auth `{code, token, instanceId}`.
- Server to client: `presence {initiator, peer: {participantId, name, instanceId, online, media} | null}`,
  `signal {from, description?|candidate?|restart?}`, `chat:message`, `peer:left`, `meeting:ended`, `session:replaced`.
- Client to server: `signal {to, ...}`, `chat:send {clientId, text}` (ack), `media:state {mic, cam}`, `leave` (ack).
- [ ] Failing tests: presence, signal relay, chat persist + dedupe, leave frees seat, replaced, ended
- [ ] Implement, run `npm test`, commit

## Task 3: Web client
Files: `web/app/{layout,page}.tsx`, `web/app/m/[code]/page.tsx`, `web/lib/{api,media,call}.ts`,
`web/components/{PreJoin,CallRoom,VideoTile,ChatPanel}.tsx`, `web/app/globals.css`.
Consumes Task 1 routes and Task 2 events. `call.ts` exports `CallSession` with
`subscribe(listener)`, `sendChat(text)`, `setMic(on)`, `setCam(on)`, `leave()`, `end()`, `destroy()`.
- [ ] Implement, `npm run build` passes, commit

## Task 4: Two-browser end-to-end test
Files: `e2e/{package.json,playwright.config.ts,call.spec.ts}` (installed Chrome, fake camera/mic).
- [ ] Tests: both sides see remote video; chat both ways; refresh recovers media and history;
      third person sees "Room is full"; leave; end for everyone; bad link
- [ ] Run until green, commit

## Task 5: Deploy and submission docs
Files: `render.yaml`, `server/.env.example`, `web/.env.example`, `README.md`, `docs/VIDEO_NOTES.md`.
- [ ] README: run, deploy, architecture, decisions, limits, scaling (transcription and summaries,
      recordings with auto-deletion, contact-sharing monitoring)
- [ ] 5-7 min video script, commit
