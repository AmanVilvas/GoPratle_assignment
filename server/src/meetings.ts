import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { Meeting, Message, Participant, type MessageDoc } from './models.js';

export const SEAT_GRACE_MS = 30_000;
const CODE_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

export type ErrorCode = 'not_found' | 'ended' | 'room_full' | 'unauthorized' | 'forbidden' | 'invalid';

const STATUS: Record<ErrorCode, number> = {
  not_found: 404, ended: 410, room_full: 409, unauthorized: 401, forbidden: 403, invalid: 400,
};

export class AppError extends Error {
  readonly status: number;
  constructor(readonly code: ErrorCode) {
    super(code);
    this.status = STATUS[code];
  }
}

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(24).toString('base64url');
const newCode = () => Array.from({ length: 10 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

export async function createMeeting() {
  const code = newCode();
  const hostKey = secret();
  await Meeting.create({ code, hostKeyHash: hash(hostKey) });
  return { code, hostKey };
}

export async function getActiveMeeting(code: string) {
  const meeting = await Meeting.findOne({ code });
  if (!meeting) throw new AppError('not_found');
  if (meeting.status === 'ended') throw new AppError('ended');
  return meeting;
}

/** Frees seats whose owners have been offline longer than the grace period. */
async function pruneSeats(code: string, seats: string[]) {
  if (seats.length === 0) return 0;
  const stale = await Participant.find({
    participantId: { $in: seats },
    online: false,
    lastSeenAt: { $lt: new Date(Date.now() - SEAT_GRACE_MS) },
  });
  if (stale.length === 0) return seats.length;
  const ids = stale.map((p) => p.participantId);
  await Meeting.updateOne({ code }, { $pull: { seats: { $in: ids } } });
  return seats.length - ids.length;
}

export async function describeMeeting(code: string) {
  const meeting = await getActiveMeeting(code);
  const taken = await pruneSeats(code, meeting.seats);
  return { code, status: meeting.status, full: taken >= 2 };
}

/** Atomic: the filter only matches while a second seat is still empty. */
async function claimSeat(code: string, participantId: string) {
  const claimed = await Meeting.findOneAndUpdate(
    { code, status: 'active', $or: [{ seats: participantId }, { 'seats.1': { $exists: false } }] },
    { $addToSet: { seats: participantId } },
    { returnDocument: 'after' },
  );
  if (!claimed) throw new AppError('room_full');
}

export async function joinMeeting(code: string, input: { name: string; token?: string; hostKey?: string }) {
  const meeting = await getActiveMeeting(code);
  await pruneSeats(code, meeting.seats);

  const existing = input.token
    ? await Participant.findOne({ meetingCode: code, tokenHash: hash(input.token) })
    : null;
  if (existing && input.token) {
    await claimSeat(code, existing.participantId);
    existing.set({ name: input.name, lastSeenAt: new Date(), leftAt: undefined });
    await existing.save();
    return { participantId: existing.participantId, token: input.token, role: existing.role, rejoined: true };
  }

  const participantId = randomUUID();
  const token = secret();
  const role = input.hostKey && hash(input.hostKey) === meeting.hostKeyHash ? 'host' : 'guest';
  // Create the record first so a claimed seat always has an owner to prune.
  await Participant.create({ meetingCode: code, participantId, tokenHash: hash(token), name: input.name, role });
  try {
    await claimSeat(code, participantId);
  } catch (error) {
    await Participant.deleteOne({ participantId });
    throw error;
  }
  return { participantId, token, role, rejoined: false };
}

export async function authenticate(code: string, token: string | undefined) {
  if (!token) throw new AppError('unauthorized');
  const participant = await Participant.findOne({ meetingCode: code, tokenHash: hash(token) });
  if (!participant) throw new AppError('unauthorized');
  return participant;
}

export async function releaseSeat(code: string, participantId: string) {
  await Meeting.updateOne({ code }, { $pull: { seats: participantId } });
  await Participant.updateOne({ participantId }, { online: false, leftAt: new Date(), lastSeenAt: new Date() });
}

export async function endMeeting(code: string, token: string | undefined) {
  const participant = await authenticate(code, token);
  if (participant.role !== 'host') throw new AppError('forbidden');
  await Meeting.updateOne({ code }, { status: 'ended', endedAt: new Date(), seats: [] });
}

/** After a restart no sockets exist, so every "online" flag is wrong. */
export async function resetPresence(seenAt = new Date()) {
  await Participant.updateMany({ online: true }, { online: false, lastSeenAt: seenAt });
}

export function toChatMessage(message: MessageDoc) {
  return {
    id: String(message._id),
    clientId: message.clientId,
    participantId: message.participantId,
    name: message.name,
    text: message.text,
    createdAt: (message.createdAt ?? new Date()).toISOString(),
  };
}

export async function chatHistory(code: string) {
  const messages = await Message.find({ meetingCode: code }).sort({ createdAt: -1 }).limit(200);
  return messages.reverse().map(toChatMessage);
}

/** A socket (re)connecting: take the seat back, unless someone else has filled the room. */
export async function resumeSeat(code: string, participantId: string) {
  const meeting = await getActiveMeeting(code);
  await pruneSeats(code, meeting.seats.filter((id) => id !== participantId));
  await claimSeat(code, participantId);
}
