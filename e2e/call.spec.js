import { spawn } from 'node:child_process';
import { test, expect } from '@playwright/test';
import { MongoMemoryServer } from '../server/node_modules/mongodb-memory-server-core/lib/index.js';

let mongo;
let api;

async function startApi() {
  api = spawn(process.execPath, ['dist/index.js'], {
    cwd: '../server',
    env: { ...process.env, PORT: '4123', MONGODB_URI: mongo.getUri('e2e'), CLIENT_ORIGIN: 'http://localhost:3123' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  await expect.poll(() => fetch('http://localhost:4123/health').then((r) => r.ok, () => false)).toBe(true);
}
const stopApi = () => new Promise((resolve) => {
  api.once('exit', resolve);
  api.kill();
});

test.beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await startApi();
});
test.afterAll(async () => {
  await stopApi();
  await mongo.stop();
});

async function person(browser) {
  const context = await browser.newContext();
  return context.newPage();
}

async function join(page, url, name, button = 'Join') {
  await page.goto(url);
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: button, exact: true }).click();
}

async function host(browser) {
  const page = await person(browser);
  await page.goto('/');
  await page.getByRole('button', { name: 'New meeting' }).click();
  await page.waitForURL(/\/m\//);
  const url = page.url();
  await page.getByLabel('Your name').fill('Ann');
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  return { page, url };
}

/** The remote video is really playing: it has frames and its clock advances. */
async function expectMedia(page) {
  const video = page.getByTestId('remote-video');
  await expect.poll(() => video.evaluate((v) => v.videoWidth > 0 && v.srcObject.getTracks().length === 2)).toBe(true);
  const before = await video.evaluate((v) => v.currentTime);
  await expect.poll(() => video.evaluate((v) => v.currentTime)).toBeGreaterThan(before + 0.5);
}

async function say(from, to, text) {
  await from.getByLabel('Message').fill(text);
  await from.getByRole('button', { name: 'Send' }).click();
  await expect(to.getByRole('complementary', { name: 'Chat' })).toContainText(text);
}

test('call, chat, refresh, server restart, full room, leave and end', async ({ browser }) => {
  const { page: ann, url } = await host(browser);
  await expect(ann.getByTestId('status')).toContainText('Waiting for the other person');

  const bob = await person(browser);
  await join(bob, url, 'Bob');
  await expect(ann.getByTestId('status')).toHaveText('Connected with Bob');
  await expect(bob.getByTestId('status')).toHaveText('Connected with Ann');
  await expectMedia(ann);
  await expectMedia(bob);

  await say(ann, bob, 'hello from ann');
  await say(bob, ann, 'hi ann');

  await ann.getByRole('button', { name: 'Mute', exact: true }).click();
  await expect(bob.getByText('Ann · muted')).toBeVisible();

  const cat = await person(browser);
  await cat.goto(url);
  await expect(cat.getByRole('heading', { name: /Room is full/ })).toBeVisible();

  // Guest refreshes: same seat, media and history come back.
  await bob.reload();
  await bob.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(bob.getByTestId('status')).toHaveText('Connected with Ann');
  await expectMedia(bob);
  await expectMedia(ann);
  await expect(bob.getByRole('complementary', { name: 'Chat' })).toContainText('hello from ann');

  // Host (the side that makes offers) refreshes too.
  await ann.reload();
  await ann.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(ann.getByTestId('status')).toHaveText('Connected with Bob');
  await expectMedia(ann);
  await expectMedia(bob);

  // The server restarts mid-call: both reconnect on their own and chat works.
  await stopApi();
  await expect(ann.getByTestId('status')).toContainText('Reconnecting to the server');
  await startApi();
  await expect(ann.getByTestId('status')).toHaveText('Connected with Bob');
  await expect(bob.getByTestId('status')).toHaveText('Connected with Ann');
  await expectMedia(ann);
  await say(bob, ann, 'back again');

  await bob.getByRole('button', { name: 'Leave' }).click();
  await expect(bob.getByRole('heading', { name: 'You left the call.' })).toBeVisible();
  await expect(ann.getByTestId('status')).toContainText('Waiting for the other person');

  await join(cat, url, 'Cat');
  await expect(ann.getByTestId('status')).toHaveText('Connected with Cat');
  await expectMedia(cat);

  await ann.getByRole('button', { name: 'End for everyone' }).click();
  await ann.getByRole('button', { name: 'Confirm end' }).click();
  await expect(cat.getByRole('heading', { name: 'The meeting has ended.' })).toBeVisible();
  await cat.goto(url);
  await expect(cat.getByRole('heading', { name: 'This meeting has ended.' })).toBeVisible();
});

test('a bad link says so', async ({ page }) => {
  await page.goto('/m/doesnotexist');
  await expect(page.getByRole('heading', { name: /does not exist/ })).toBeVisible();
});

test('camera and microphone blocked: can still join and chat', async ({ browser }) => {
  const { page: ann, url } = await host(browser);
  const bob = await person(browser);
  await bob.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', 'NotAllowedError'));
  });
  await join(bob, url, 'Bob');
  await expect(bob.getByTestId('status')).toHaveText('Connected with Ann');
  await expectMedia(bob); // still receives the other side
  await say(bob, ann, 'my camera is blocked');
});
