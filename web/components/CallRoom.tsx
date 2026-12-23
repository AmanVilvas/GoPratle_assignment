'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import type { CallSession, CallState } from '@/lib/call';
import { clearSeat } from '@/lib/storage';
import { ChatPanel } from './ChatPanel';
import { VideoTile } from './VideoTile';

interface Props {
  code: string;
  session: CallSession;
  onExit: (title: string, canRejoin: boolean) => void;
}

function status(state: CallState): string {
  if (!state.serverOnline) return 'Reconnecting to the server…';
  if (!state.peer) return 'Waiting for the other person. Share the invite link.';
  if (state.link === 'connected') {
    return state.peer.online ? `Connected with ${state.peer.name}` : `${state.peer.name} is reconnecting…`;
  }
  if (!state.peer.online) return `${state.peer.name} lost connection. Waiting for them to come back…`;
  return state.link === 'reconnecting' ? 'Reconnecting…' : `Connecting to ${state.peer.name}…`;
}

export function CallRoom({ code, session, onExit }: Props) {
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);
  const [chatOpen, setChatOpen] = useState(true);
  const [copied, setCopied] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);

  useEffect(() => {
    session.start();
    return () => session.destroy();
  }, [session]);

  useEffect(() => {
    if (state.phase === 'active') return;
    if (state.phase === 'left' || state.phase === 'ended') clearSeat(code);
    if (state.phase === 'left') onExit('You left the call.', true);
    else if (state.phase === 'ended') onExit('The meeting has ended.', false);
    else if (state.phase === 'replaced') onExit('This call was opened in another tab.', true);
    else onExit(state.error ?? 'The call could not continue.', true);
  }, [state.phase]); // eslint-disable-line react-hooks/exhaustive-deps

  async function copyLink() {
    await navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 2_000);
  }

  const { peer } = state;
  const isHost = session.role === 'host';
  const remoteHasVideo = Boolean(state.remoteStream?.getVideoTracks().length) && peer?.media?.cam !== false;
  const hasAudio = session.localStream.getAudioTracks().length > 0;
  const hasVideo = session.localStream.getVideoTracks().length > 0;

  return (
    <main className={`call ${chatOpen ? 'with-chat' : ''}`}>
      <header>
        <p role="status" data-testid="status" className={state.link === 'connected' && state.serverOnline ? '' : 'pending'}>
          {status(state)}
        </p>
        <button onClick={copyLink}>{copied ? 'Copied' : 'Copy invite link'}</button>
      </header>
      {state.struggling && (
        <p className="warning">Still trying. A firewall or VPN may be blocking the video; chat keeps working.</p>
      )}
      {state.error && <p className="error" role="alert">{state.error}</p>}

      <section className="stage">
        {peer ? (
          <VideoTile testId="remote-video" className="remote" stream={state.remoteStream} label={peer.name}
            showVideo={remoteHasVideo} micOff={peer.media?.mic === false} />
        ) : (
          <div className="tile remote empty">
            <p>You’re the only one here.</p>
          </div>
        )}
        <VideoTile testId="local-video" className="local" stream={session.localStream} label="You"
          showVideo={state.cam} micOff={!state.mic} muted mirrored />
      </section>

      {chatOpen && (
        <ChatPanel messages={state.messages} selfId={session.participantId} online={state.serverOnline}
          onSend={(text) => session.sendChat(text)} />
      )}

      <footer>
        <button onClick={() => session.setMedia({ mic: !state.mic })} disabled={!hasAudio} aria-pressed={!state.mic}>
          {state.mic ? 'Mute' : 'Unmute'}
        </button>
        <button onClick={() => session.setMedia({ cam: !state.cam })} disabled={!hasVideo} aria-pressed={!state.cam}>
          {state.cam ? 'Stop camera' : 'Start camera'}
        </button>
        <button onClick={() => setChatOpen(!chatOpen)} aria-pressed={chatOpen}>Chat</button>
        <button className="danger" onClick={() => void session.leave()}>Leave</button>
        {isHost && (
          <button className="danger" onClick={() => (confirmEnd ? void session.end() : setConfirmEnd(true))}
            onBlur={() => setConfirmEnd(false)}>
            {confirmEnd ? 'Confirm end' : 'End for everyone'}
          </button>
        )}
      </footer>
    </main>
  );
}
