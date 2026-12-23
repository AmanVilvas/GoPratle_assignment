# 1:1 video call: design (approved 2026-12-23)

## Intent
Hiring assignment (72h). A small, reliable one-to-one video call app with invite links,
to be used live in the next interview round. Stability and clarity beat features.

## Requirements
1. Create a room, join by link.
2. Audio/video with mic, camera, leave, and end-for-everyone.
3. REST APIs + MongoDB for meetings, participants, chat history.
4. Clean recovery from disconnections and common errors.
Stack: Next.js, Node + Express, MongoDB. Deploy: web on Vercel, API on Render, data on Atlas.
Non-goals: accounts, group calls, recording, transcription (scaling notes only).

## Approaches
- **Direct WebRTC + Socket.IO signaling + TURN (chosen):** media goes browser to browser;
  the reconnection logic is ours and explainable. Cost: we handle it ourselves.
- **LiveKit (hosted SFU):** less code, easier recording/transcription later, but the hard
  parts live inside their service.

## Behavior
- Home creates a meeting and shows a link to copy.
- Pre-join: name, camera preview, mic/camera toggles.
- Call: two tiles, mic, camera, leave, "End for everyone" (creator), chat panel.
- Third person: "Room is full". Refresh returns you to your seat with chat history.
- A dropped person keeps the seat for 30s.
- Camera/mic blocked: join anyway (chat, and whatever device works).
- Wrong or ended link: clear message.

## Key decisions
- **Seats:** `Meeting.seats` holds at most 2 participant ids, claimed with one atomic update.
  Stale seats (offline over 30s) are pruned on join, so no timers.
- **Identity:** server issues a random token per participant (stored hashed); the tab keeps
  it in sessionStorage. The creator also holds a host key in localStorage.
- **Single offerer:** the server tells one side it is the initiator. Only that side creates
  offers and ICE restarts, so offer collisions cannot happen.
- **Rebuild rule:** each page load has an instanceId. A new peer instanceId means a new
  RTCPeerConnection; the same instanceId keeps the connection and restarts ICE if broken.
- **Chat** goes through the server (persisted), with a client message id so retries do not duplicate.
- Mic/camera toggles flip `track.enabled`, so no renegotiation.
- Single API instance; scaling out needs the Socket.IO Redis adapter.
