import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { resetPresence } from '../src/meetings.js';
import { Participant } from '../src/models.js';
import { clearDb, startDb, stopDb } from './db.js';

const app = createApp({ clientOrigins: ['http://localhost:3000'], iceServers: [{ urls: 'stun:example.org' }], rateLimit: false });

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

const create = async () => (await request(app).post('/api/meetings').expect(201)).body as { code: string; hostKey: string };
const join = (code: string, body: object) => request(app).post(`/api/meetings/${code}/participants`).send(body);
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('meetings API', () => {
  it('creates a meeting and reports its status', async () => {
    const { code } = await create();
    expect(code).toMatch(/^[a-z2-9]{10}$/);
    const res = await request(app).get(`/api/meetings/${code}`).expect(200);
    expect(res.body).toEqual({ code, status: 'active', full: false });
  });

  it('404s an unknown meeting', async () => {
    await request(app).get('/api/meetings/nope').expect(404, { error: 'not_found' });
    await join('nope', { name: 'A' }).expect(404, { error: 'not_found' });
  });

  it('rejects a blank or oversized name', async () => {
    const { code } = await create();
    await join(code, { name: '   ' }).expect(400, { error: 'invalid' });
    await join(code, { name: 'x'.repeat(41) }).expect(400, { error: 'invalid' });
  });

  it('gives the creator the host role and returns ICE servers', async () => {
    const { code, hostKey } = await create();
    const host = await join(code, { name: 'Host', hostKey }).expect(201);
    expect(host.body.role).toBe('host');
    expect(host.body.iceServers).toEqual([{ urls: 'stun:example.org' }]);
    const guest = await join(code, { name: 'Guest', hostKey: 'wrong' }).expect(201);
    expect(guest.body.role).toBe('guest');
  });

  it('turns away a third person', async () => {
    const { code } = await create();
    await join(code, { name: 'A' }).expect(201);
    await join(code, { name: 'B' }).expect(201);
    await join(code, { name: 'C' }).expect(409, { error: 'room_full' });
  });

  it('gives the last seat to exactly one of two simultaneous joins', async () => {
    const { code } = await create();
    await join(code, { name: 'A' }).expect(201);
    const results = await Promise.all([join(code, { name: 'B' }), join(code, { name: 'C' })]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('returns the same seat to the same token, even when full', async () => {
    const { code } = await create();
    const a = await join(code, { name: 'A' }).expect(201);
    await join(code, { name: 'B' }).expect(201);
    const again = await join(code, { name: 'A', token: a.body.token }).expect(200);
    expect(again.body.participantId).toBe(a.body.participantId);
  });

  it('frees a seat whose owner has been offline past the grace period', async () => {
    const { code } = await create();
    const a = await join(code, { name: 'A' }).expect(201);
    await join(code, { name: 'B' }).expect(201);
    await Participant.updateOne({ participantId: a.body.participantId }, { lastSeenAt: new Date(Date.now() - 31_000) });
    await join(code, { name: 'C' }).expect(201);
  });

  it('does not lock anyone out after a server restart left stale online flags', async () => {
    const { code } = await create();
    await join(code, { name: 'A' }).expect(201);
    await join(code, { name: 'B' }).expect(201);
    await Participant.updateMany({}, { online: true, lastSeenAt: new Date(0) });
    await join(code, { name: 'C' }).expect(409);
    await resetPresence(new Date(Date.now() - 31_000));
    await join(code, { name: 'C' }).expect(201);
  });

  it('requires a token for chat history', async () => {
    const { code } = await create();
    const a = await join(code, { name: 'A' }).expect(201);
    await request(app).get(`/api/meetings/${code}/messages`).expect(401, { error: 'unauthorized' });
    await request(app).get(`/api/meetings/${code}/messages`).set(bearer(a.body.token)).expect(200, { messages: [] });
  });

  it('lets only the host end the meeting', async () => {
    const { code, hostKey } = await create();
    const host = await join(code, { name: 'Host', hostKey });
    const guest = await join(code, { name: 'Guest' });
    await request(app).post(`/api/meetings/${code}/end`).set(bearer(guest.body.token)).expect(403, { error: 'forbidden' });
    await request(app).post(`/api/meetings/${code}/end`).set(bearer(host.body.token)).expect(204);
    await join(code, { name: 'Late' }).expect(410, { error: 'ended' });
  });
});
