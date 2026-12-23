import cors from 'cors';
import express, { type ErrorRequestHandler, type Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { z } from 'zod';
import type { AppConfig } from './config.js';
import { AppError, authenticate, chatHistory, createMeeting, describeMeeting, endMeeting, joinMeeting } from './meetings.js';

const joinSchema = z.object({
  name: z.string().trim().min(1).max(40),
  token: z.string().max(100).optional(),
  hostKey: z.string().max(100).optional(),
});

const bearer = (req: Request) => req.headers.authorization?.replace(/^Bearer /, '');
const codeOf = (req: Request) => String(req.params.code);

export interface AppHooks {
  onMeetingEnded?: (code: string) => void;
}

export function createApp(config: AppConfig, hooks: AppHooks = {}) {
  const app = express();
  app.set('trust proxy', 1); // Render terminates TLS in front of us
  app.use(helmet());
  app.use(cors({ origin: config.clientOrigins }));
  app.use(express.json({ limit: '10kb' }));

  const limit = config.rateLimit
    ? rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false })
    : (_req: unknown, _res: unknown, next: () => void) => next();

  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/meetings', limit, async (_req, res) => {
    res.status(201).json(await createMeeting());
  });

  app.get('/api/meetings/:code', async (req, res) => {
    res.json(await describeMeeting(codeOf(req)));
  });

  app.post('/api/meetings/:code/participants', limit, async (req, res) => {
    const body = joinSchema.safeParse(req.body);
    if (!body.success) throw new AppError('invalid');
    const { rejoined, ...joined } = await joinMeeting(codeOf(req), body.data);
    res.status(rejoined ? 200 : 201).json({ ...joined, iceServers: config.iceServers });
  });

  app.get('/api/meetings/:code/messages', async (req, res) => {
    await authenticate(codeOf(req), bearer(req));
    res.json({ messages: await chatHistory(codeOf(req)) });
  });

  app.post('/api/meetings/:code/end', async (req, res) => {
    await endMeeting(codeOf(req), bearer(req));
    hooks.onMeetingEnded?.(codeOf(req));
    res.status(204).end();
  });

  const onError: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof AppError) {
      res.status(error.status).json({ error: error.code });
    } else if (error?.type === 'entity.parse.failed' || error?.type === 'entity.too.large') {
      res.status(400).json({ error: 'invalid' });
    } else {
      console.error(error);
      res.status(500).json({ error: 'server_error' });
    }
  };
  app.use(onError);

  return app;
}
