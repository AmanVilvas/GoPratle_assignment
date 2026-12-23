export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000').replace(/\/$/, '');

export interface JoinResult {
  participantId: string;
  token: string;
  role: 'host' | 'guest';
  iceServers: RTCIceServer[];
}

export interface ChatMessage {
  id: string;
  clientId: string;
  participantId: string;
  name: string;
  text: string;
  createdAt: string;
}

const MESSAGES: Record<string, string> = {
  not_found: 'This meeting does not exist. Check the link.',
  ended: 'This meeting has ended.',
  room_full: 'Room is full. Only two people can join.',
  unauthorized: 'Your session expired. Reload the page to join again.',
  forbidden: 'Only the meeting creator can do that.',
  invalid: 'Please check what you entered.',
  rate_limited: 'Too many requests. Wait a minute and try again.',
  network: 'Cannot reach the server. Check your connection and try again.',
};

export const describeError = (code: string) => MESSAGES[code] ?? 'Something went wrong. Please try again.';

export class ApiError extends Error {
  constructor(readonly code: string) {
    super(describeError(code));
  }
}

async function call<T>(path: string, init: RequestInit = {}, token?: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      // Long enough for a sleeping free-tier server to wake up.
      signal: AbortSignal.timeout(90_000),
    });
  } catch {
    throw new ApiError('network');
  }
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status === 429 ? 'rate_limited' : (body.error ?? 'server_error'));
  return body as T;
}

export const createMeeting = () => call<{ code: string; hostKey: string }>('/api/meetings', { method: 'POST' });

export const getMeeting = (code: string) =>
  call<{ code: string; status: string; full: boolean }>(`/api/meetings/${encodeURIComponent(code)}`);

export const joinMeeting = (code: string, body: { name: string; token?: string; hostKey?: string }) =>
  call<JoinResult>(`/api/meetings/${encodeURIComponent(code)}/participants`, { method: 'POST', body: JSON.stringify(body) });

export const getMessages = (code: string, token: string) =>
  call<{ messages: ChatMessage[] }>(`/api/meetings/${encodeURIComponent(code)}/messages`, {}, token);

export const endMeeting = (code: string, token: string) =>
  call<void>(`/api/meetings/${encodeURIComponent(code)}/end`, { method: 'POST' }, token);
