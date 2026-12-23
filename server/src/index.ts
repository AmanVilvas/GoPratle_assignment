import { createServer } from 'node:http';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { resetPresence } from './meetings.js';
import { attachRealtime } from './realtime.js';

const config = loadConfig();
await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 10_000 });
await resetPresence();

let endRoom: (code: string) => void = () => {};
const server = createServer(createApp(config, { onMeetingEnded: (code) => endRoom(code) }));
const realtime = attachRealtime(server, config);
endRoom = realtime.endRoom;

server.listen(config.port, () => console.log(`API listening on :${config.port}`));

process.once('SIGTERM', async () => {
  await realtime.close();
  await mongoose.disconnect();
  process.exit(0);
});
