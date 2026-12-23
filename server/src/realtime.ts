import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import type { AppConfig } from './config.js';
import { AppError, authenticate, getActiveMeeting, releaseSeat, resumeSeat, toChatMessage } from './meetings.js';
import { Meeting, Message, Participant } from './models.js';

interface Session {
  code: string;
  participantId: string;
  name: string;
  instanceId: string;
  media: { mic: boolean; cam: boolean };
  /** Set when the disconnect is deliberate, so it is not treated as a dropped connection. */
  closing?: boolean;
}

const authSchema = z.object({
  code: z.string().max(40),
  token: z.string().max(100),
  instanceId: z.string().min(1).max(64),
});
const chatSchema = z.object({ clientId: z.string().min(1).max(64), text: z.string().trim().min(1).max(1000) });
const signalSchema = z.object({
  to: z.string().max(64),
  description: z.object({ type: z.enum(['offer', 'answer']), sdp: z.string() }).optional(),
  candidate: z.record(z.string(), z.unknown()).nullable().optional(),
  restart: z.boolean().optional(),
});
const mediaSchema = z.object({ mic: z.boolean(), cam: z.boolean() });

type Ack = (result: object) => void;
const reply = (ack: unknown, result: object) => {
  if (typeof ack === 'function') (ack as Ack)(result);
};

export function attachRealtime(httpServer: HttpServer, config: AppConfig) {
  const io = new Server(httpServer, {
    cors: { origin: config.clientOrigins },
    maxHttpBufferSize: 100_000,
    pingInterval: 5_000,
    pingTimeout: 5_000, // notice a dead connection within about 10s
  });
  const live = new Map<string, Socket>(); // participantId -> current socket
  const queues = new Map<string, Promise<void>>();

  const session = (socket: Socket) => socket.data as Session;

  /** Sends each connected seat its view of the room. Serialised per meeting so it never goes stale. */
  function broadcastPresence(code: string) {
    const run = async () => {
      const meeting = await Meeting.findOne({ code });
      if (!meeting || meeting.status === 'ended') return;
      const people = await Participant.find({ participantId: { $in: meeting.seats } });
      for (const me of meeting.seats) {
        const socket = live.get(me);
        if (!socket) continue;
        const otherId = meeting.seats.find((id) => id !== me);
        const other = people.find((p) => p.participantId === otherId);
        const otherSession = otherId ? live.get(otherId)?.data as Session | undefined : undefined;
        socket.emit('presence', {
          initiator: meeting.seats[0] === me,
          peer: other
            ? {
                participantId: other.participantId,
                name: other.name,
                online: Boolean(otherSession),
                instanceId: otherSession?.instanceId ?? null,
                media: otherSession?.media ?? null,
              }
            : null,
        });
      }
    };
    const queued = (queues.get(code) ?? Promise.resolve()).then(run).catch((error) => console.error(error));
    queues.set(code, queued);
    void queued.then(() => {
      if (queues.get(code) === queued) queues.delete(code);
    });
    return queued;
  }

  io.use(async (socket, next) => {
    try {
      const auth = authSchema.safeParse(socket.handshake.auth);
      if (!auth.success) throw new AppError('unauthorized');
      const { code, token, instanceId } = auth.data;
      await getActiveMeeting(code);
      const participant = await authenticate(code, token);
      await resumeSeat(code, participant.participantId);
      socket.data = {
        code,
        instanceId,
        participantId: participant.participantId,
        name: participant.name,
        media: { mic: true, cam: true },
      } satisfies Session;
      next();
    } catch (error) {
      if (!(error instanceof AppError)) console.error(error);
      next(new Error(error instanceof AppError ? error.code : 'server_error'));
    }
  });

  io.on('connection', (socket) => {
    const me = session(socket);
    const previous = live.get(me.participantId);
    if (previous) {
      session(previous).closing = true;
      previous.emit('session:replaced');
      previous.disconnect(true);
    }
    live.set(me.participantId, socket);
    void socket.join(me.code);

    socket.on('signal', (payload) => {
      const signal = signalSchema.safeParse(payload);
      if (signal.success) socket.to(me.code).emit('signal', { from: me.instanceId, ...signal.data });
    });

    socket.on('media:state', (payload) => {
      const media = mediaSchema.safeParse(payload);
      if (!media.success) return;
      me.media = media.data;
      void broadcastPresence(me.code);
    });

    socket.on('chat:send', async (payload, ack) => {
      const chat = chatSchema.safeParse(payload);
      if (!chat.success) return reply(ack, { ok: false, error: 'invalid' });
      try {
        const saved = await Message.findOneAndUpdate(
          { meetingCode: me.code, participantId: me.participantId, clientId: chat.data.clientId },
          { $setOnInsert: { name: me.name, text: chat.data.text } },
          { upsert: true, returnDocument: 'after' },
        );
        const message = toChatMessage(saved!);
        io.to(me.code).emit('chat:message', message);
        reply(ack, { ok: true, message });
      } catch (error) {
        console.error(error);
        reply(ack, { ok: false, error: 'server_error' });
      }
    });

    socket.on('leave', async (ack) => {
      me.closing = true;
      live.delete(me.participantId);
      await releaseSeat(me.code, me.participantId);
      socket.to(me.code).emit('peer:left');
      reply(ack, { ok: true });
      socket.disconnect(true);
      await broadcastPresence(me.code);
    });

    socket.on('disconnect', async () => {
      if (me.closing) return;
      live.delete(me.participantId);
      await Participant.updateOne({ participantId: me.participantId }, { online: false, lastSeenAt: new Date() });
      await broadcastPresence(me.code);
    });

    void Participant.updateOne({ participantId: me.participantId }, { online: true, lastSeenAt: new Date() })
      .then(() => broadcastPresence(me.code))
      .catch((error) => console.error(error));
  });

  function endRoom(code: string) {
    for (const socket of live.values()) {
      const s = session(socket);
      if (s.code !== code) continue;
      s.closing = true;
      live.delete(s.participantId);
      socket.emit('meeting:ended');
      socket.disconnect(true);
    }
  }

  async function close() {
    for (const socket of live.values()) session(socket).closing = true;
    await io.close();
    await Promise.all(queues.values());
  }

  return { io, endRoom, close };
}
