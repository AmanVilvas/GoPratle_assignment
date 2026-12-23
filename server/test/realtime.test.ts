import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { io as connectClient, type Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { Message } from '../src/models.js';
import { attachRealtime } from '../src/realtime.js';
import { clearDb, startDb, stopDb } from './db.js';

const config = { clientOrigins: ['http://localhost:3000'], iceServers: [], rateLimit: false };
let server: Server;
let url: string;
let app: ReturnType<typeof createApp>;
let closeRealtime: () => Promise<void>;
const sockets: Socket[] = [];

beforeAll(async () => {
  await startDb();
  let endRoom: (code: string) => void = () => {};
  app = createApp(config, { onMeetingEnded: (code) => endRoom(code) });
  server = createServer(app);
  const realtime = attachRealtime(server, config);
  endRoom = realtime.endRoom;
  closeRealtime = realtime.close;
  await new Promise<void>((resolve) => server.listen(0, resolve));
  url = `http://localhost:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await closeRealtime();
  await stopDb();
});
beforeEach(clearDb);
afterEach(() => sockets.splice(0).forEach((s) => s.disconnect()));

const next = <T = any>(socket: Socket, event: string, match: (value: T) => boolean = () => true) =>
  new Promise<T>((resolve) => {
    const listen = (value: T) => {
      if (!match(value)) return;
      socket.off(event, listen);
      resolve(value);
    };
    socket.on(event, listen);
  });

async function meeting() {
  const { code, hostKey } = (await request(app).post('/api/meetings')).body;
  const join = async (name: string, extra: object = {}) =>
    (await request(app).post(`/api/meetings/${code}/participants`).send({ name, ...extra })).body;
  return { code, hostKey, join };
}

function open(code: string, token: string, instanceId: string) {
  const socket = connectClient(url, { auth: { code, token, instanceId }, transports: ['websocket'], reconnection: false });
  sockets.push(socket);
  return socket;
}

async function pair() {
  const room = await meeting();
  const a = await room.join('Ann', { hostKey: room.hostKey });
  const b = await room.join('Bob');
  const sa = open(room.code, a.token, 'ia');
  await next(sa, 'presence');
  const aSeesB = next(sa, 'presence', (p: any) => p.peer?.online);
  const sb = open(room.code, b.token, 'ib');
  const [pa, pb] = await Promise.all([aSeesB, next(sb, 'presence')]);
  return { ...room, a, b, sa, sb, pa, pb };
}

describe('realtime', () => {
  it('rejects a bad token', async () => {
    const room = await meeting();
    const error = await next<Error>(open(room.code, 'bad', 'x'), 'connect_error');
    expect(error.message).toBe('unauthorized');
  });

  it('tells each side about the other and picks one initiator', async () => {
    const { pa, pb } = await pair();
    expect(pa).toMatchObject({ initiator: true, peer: { name: 'Bob', instanceId: 'ib', online: true } });
    expect(pb).toMatchObject({ initiator: false, peer: { name: 'Ann', instanceId: 'ia', online: true } });
  });

  it('relays signals to the other side', async () => {
    const { sa, sb } = await pair();
    const got = next(sb, 'signal');
    sa.emit('signal', { to: 'ib', restart: true });
    expect(await got).toEqual({ from: 'ia', to: 'ib', restart: true });
  });

  it('stores a resent chat message once and delivers it', async () => {
    const { sa, sb } = await pair();
    const got = next(sb, 'chat:message');
    const send = () => sa.emitWithAck('chat:send', { clientId: 'c1', text: ' hello ' });
    const first = await send();
    const second = await send();
    expect((await got).text).toBe('hello');
    expect(second.message.id).toBe(first.message.id);
    expect(await Message.countDocuments()).toBe(1);
  });

  it('rejects empty and oversized chat', async () => {
    const { sa } = await pair();
    expect(await sa.emitWithAck('chat:send', { clientId: 'c', text: '  ' })).toEqual({ ok: false, error: 'invalid' });
    expect(await sa.emitWithAck('chat:send', { clientId: 'd', text: 'x'.repeat(1001) })).toEqual({ ok: false, error: 'invalid' });
  });

  it('marks a dropped peer offline but keeps the seat', async () => {
    const { sa, sb, join } = await pair();
    const away = next(sa, 'presence', (p: any) => p.peer?.online === false);
    sb.disconnect();
    await away;
    expect(await join('Cat')).toEqual({ error: 'room_full' });
  });

  it('frees the seat when someone leaves', async () => {
    const { sa, sb, join } = await pair();
    const left = next(sa, 'peer:left');
    await sb.emitWithAck('leave');
    await left;
    expect((await join('Cat')).role).toBe('guest');
  });

  it('tells an older tab that it was replaced', async () => {
    const { code, b, sb } = await pair();
    const replaced = next(sb, 'session:replaced');
    open(code, b.token, 'ib2');
    await replaced;
  });

  it('ends the meeting for both', async () => {
    const { code, a, sa, sb } = await pair();
    const both = Promise.all([next(sa, 'meeting:ended'), next(sb, 'meeting:ended')]);
    await request(app).post(`/api/meetings/${code}/end`).set({ Authorization: `Bearer ${a.token}` }).expect(204);
    await both;
  });
});
