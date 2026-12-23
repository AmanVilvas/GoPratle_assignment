import { io, type Socket } from 'socket.io-client';
import { API_URL, describeError, endMeeting, getMessages, type ChatMessage, type JoinResult } from './api';
import { stopMedia } from './media';

export interface Peer {
  name: string;
  online: boolean;
  instanceId: string | null;
  media: { mic: boolean; cam: boolean } | null;
}

export interface CallState {
  /** `active` until the call is over for this tab. */
  phase: 'active' | 'left' | 'ended' | 'replaced' | 'failed';
  serverOnline: boolean;
  peer: Peer | null;
  /** State of the browser-to-browser media connection. */
  link: 'idle' | 'connecting' | 'connected' | 'reconnecting';
  struggling: boolean;
  messages: ChatMessage[];
  remoteStream: MediaStream | null;
  mic: boolean;
  cam: boolean;
  error: string | null;
}

interface Signal {
  from: string;
  to: string;
  description?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit | null;
  restart?: boolean;
}

export interface CallOptions {
  code: string;
  join: JoinResult;
  stream: MediaStream;
  mic: boolean;
  cam: boolean;
}

const FATAL = ['unauthorized', 'ended', 'not_found', 'room_full'];
const RETRY_MS = 8_000;

const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16)).join('');

/**
 * One call in one tab: a signaling socket plus at most one RTCPeerConnection.
 * The server names one side the initiator and only that side makes offers.
 */
export class CallSession {
  private state: CallState;
  private listeners = new Set<() => void>();
  private readonly instanceId = randomId();
  private socket: Socket | null = null;
  private pc: RTCPeerConnection | null = null;
  private peerInstance: string | null = null;
  private initiator = false;
  private signalQueue: Promise<void> = Promise.resolve();
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private stopTimer: ReturnType<typeof setTimeout> | undefined;
  private retries = 0;

  constructor(private readonly options: CallOptions) {
    this.state = {
      phase: 'active',
      serverOnline: false,
      peer: null,
      link: 'idle',
      struggling: false,
      messages: [],
      remoteStream: null,
      mic: options.mic && options.stream.getAudioTracks().length > 0,
      cam: options.cam && options.stream.getVideoTracks().length > 0,
      error: null,
    };
    this.applyTrackState();
  }

  get localStream() {
    return this.options.stream;
  }

  get role() {
    return this.options.join.role;
  }

  get participantId() {
    return this.options.join.participantId;
  }

  getState = () => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private set(patch: Partial<CallState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  start() {
    clearTimeout(this.stopTimer);
    if (this.socket || this.state.phase !== 'active') return;
    const { code, join } = this.options;
    const socket = io(API_URL, { auth: { code, token: join.token, instanceId: this.instanceId } });
    this.socket = socket;

    socket.on('connect', () => {
      this.set({ serverOnline: true, error: null });
      socket.emit('media:state', { mic: this.state.mic, cam: this.state.cam });
      void this.loadHistory();
    });
    socket.on('connect_error', (error) => {
      if (FATAL.includes(error.message)) return this.finish('failed', describeError(error.message));
      this.set({ serverOnline: false });
      // Socket.IO retries network errors itself, but not a rejection from the server.
      if (!socket.active) setTimeout(() => this.socket === socket && socket.connect(), 2_000);
    });
    socket.on('disconnect', (reason) => {
      this.set({ serverOnline: false });
      if (reason === 'io server disconnect') setTimeout(() => this.socket === socket && socket.connect(), 1_000);
    });
    socket.on('presence', (presence: { initiator: boolean; peer: Peer | null }) => this.onPresence(presence));
    socket.on('signal', (signal: Signal) => {
      this.signalQueue = this.signalQueue.then(() => this.onSignal(signal)).catch((e) => console.warn('signal', e));
    });
    socket.on('chat:message', (message: ChatMessage) => this.addMessages([message]));
    socket.on('peer:left', () => {
      this.closePeer();
      this.set({ peer: null });
    });
    socket.on('meeting:ended', () => this.finish('ended'));
    socket.on('session:replaced', () => this.finish('replaced'));
  }

  private async loadHistory() {
    try {
      const { messages } = await getMessages(this.options.code, this.options.join.token);
      this.addMessages(messages);
    } catch {
      this.set({ error: 'Could not load earlier messages.' });
    }
  }

  private addMessages(incoming: ChatMessage[]) {
    const byId = new Map(this.state.messages.map((m) => [m.id, m]));
    incoming.forEach((m) => byId.set(m.id, m));
    this.set({ messages: [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)) });
  }

  private onPresence({ initiator, peer }: { initiator: boolean; peer: Peer | null }) {
    const cameBack = peer?.online === true && this.state.peer?.online === false;
    this.initiator = initiator;
    this.set({ peer });
    if (!peer) return this.closePeer();
    if (!peer.instanceId) return; // offline: keep the connection, media may still be flowing

    if (peer.instanceId !== this.peerInstance) {
      this.openPeer(peer.instanceId);
    } else if (cameBack && this.pc?.connectionState !== 'connected') {
      this.recover();
    }
  }

  private openPeer(peerInstance: string) {
    this.closePeer();
    const pc = new RTCPeerConnection({ iceServers: this.options.join.iceServers });
    const remote = new MediaStream();
    this.pc = pc;
    this.peerInstance = peerInstance;
    this.set({ link: 'connecting', remoteStream: remote });

    pc.onicecandidate = ({ candidate }) => this.signal({ candidate: candidate?.toJSON() ?? null });
    pc.ontrack = ({ track }) => {
      remote.addTrack(track);
      this.set({});
    };
    pc.onconnectionstatechange = () => {
      if (pc !== this.pc) return;
      if (pc.connectionState === 'connected') {
        clearTimeout(this.retryTimer);
        this.retries = 0;
        this.set({ link: 'connected', struggling: false });
      } else if (pc.connectionState === 'disconnected') {
        this.set({ link: 'reconnecting' });
        this.scheduleRecovery(3_000); // short blips often heal on their own
      } else if (pc.connectionState === 'failed') {
        this.set({ link: 'reconnecting' });
        this.recover();
      }
    };

    if (this.initiator) {
      for (const kind of ['audio', 'video'] as const) {
        const track = this.options.stream.getTracks().find((t) => t.kind === kind);
        pc.addTransceiver(track ?? kind, { direction: 'sendrecv', streams: [this.options.stream] });
      }
      void this.offer(false);
    }
    this.scheduleRecovery(RETRY_MS);
  }

  private closePeer() {
    clearTimeout(this.retryTimer);
    this.pc?.close();
    this.pc = null;
    this.peerInstance = null;
    this.retries = 0;
    this.set({ link: 'idle', remoteStream: null, struggling: false });
  }

  private scheduleRecovery(delay: number) {
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.recover(), delay);
  }

  /** Restart ICE (or ask the initiator to), and keep trying until connected. */
  private recover() {
    if (!this.pc || this.pc.connectionState === 'connected') return;
    if (this.state.peer?.online && this.socket?.connected) {
      this.retries += 1;
      if (this.retries >= 3) this.set({ struggling: true });
      if (this.initiator) void this.offer(true);
      else this.signal({ restart: true });
    }
    this.scheduleRecovery(RETRY_MS);
  }

  private async offer(iceRestart: boolean) {
    const pc = this.pc;
    if (!pc) return;
    try {
      await pc.setLocalDescription(await pc.createOffer({ iceRestart }));
      if (pc === this.pc) this.signal({ description: pc.localDescription!.toJSON() });
    } catch (error) {
      console.warn('offer', error);
    }
  }

  private signal(payload: Omit<Signal, 'from' | 'to'>) {
    // Never queue while offline: a stale offer or candidate is worse than a lost one.
    if (this.peerInstance && this.socket?.connected) this.socket.emit('signal', { to: this.peerInstance, ...payload });
  }

  private async onSignal({ from, to, description, candidate, restart }: Signal) {
    const pc = this.pc;
    if (!pc || to !== this.instanceId || from !== this.peerInstance) return; // meant for an older connection
    if (restart) {
      if (this.initiator) await this.offer(true);
    } else if (description?.type === 'offer' && !this.initiator) {
      await pc.setRemoteDescription(description);
      for (const transceiver of pc.getTransceivers()) {
        const track = this.options.stream.getTracks().find((t) => t.kind === transceiver.receiver.track.kind);
        transceiver.direction = 'sendrecv';
        await transceiver.sender.replaceTrack(track ?? null);
      }
      await pc.setLocalDescription(await pc.createAnswer());
      this.signal({ description: pc.localDescription!.toJSON() });
    } else if (description?.type === 'answer' && pc.signalingState === 'have-local-offer') {
      await pc.setRemoteDescription(description);
    } else if (candidate !== undefined) {
      await pc.addIceCandidate(candidate ?? undefined).catch(() => {});
    }
  }

  sendChat(text: string): Promise<boolean> {
    return this.deliver(text, randomId(), 2);
  }

  /** Retries reuse the same clientId, so the server stores the message once. */
  private async deliver(text: string, clientId: string, retries: number): Promise<boolean> {
    if (!this.socket?.connected) return false;
    try {
      const result = await this.socket.timeout(5_000).emitWithAck('chat:send', { clientId, text });
      if (result.ok) this.addMessages([result.message]);
      return result.ok;
    } catch {
      return retries > 0 ? this.deliver(text, clientId, retries - 1) : false;
    }
  }

  private applyTrackState() {
    this.options.stream.getAudioTracks().forEach((t) => (t.enabled = this.state.mic));
    this.options.stream.getVideoTracks().forEach((t) => (t.enabled = this.state.cam));
  }

  setMedia(patch: { mic?: boolean; cam?: boolean }) {
    this.set(patch);
    this.applyTrackState();
    this.socket?.emit('media:state', { mic: this.state.mic, cam: this.state.cam });
  }

  async leave() {
    // If the server is unreachable the seat frees itself after the grace period.
    await this.socket?.timeout(2_000).emitWithAck('leave').catch(() => {});
    this.finish('left');
  }

  async end() {
    try {
      await endMeeting(this.options.code, this.options.join.token);
      this.finish('ended');
    } catch (error) {
      this.set({ error: (error as Error).message });
    }
  }

  private finish(phase: CallState['phase'], error: string | null = null) {
    if (this.state.phase !== 'active') return;
    this.disconnect();
    stopMedia(this.options.stream);
    this.set({ phase, error });
  }

  private disconnect() {
    const socket = this.socket;
    this.socket = null;
    socket?.removeAllListeners();
    socket?.disconnect();
    this.closePeer();
  }

  /** Called on unmount. Camera stop is deferred so React's dev double-mount can restart. */
  destroy() {
    this.disconnect();
    this.stopTimer = setTimeout(() => stopMedia(this.options.stream), 0);
  }
}
