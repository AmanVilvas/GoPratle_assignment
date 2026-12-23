'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { getMeeting, joinMeeting } from '@/lib/api';
import { CallSession } from '@/lib/call';
import { getLocalMedia, stopMedia, type LocalMedia } from '@/lib/media';
import { clearSeat, readHostKey, readSeat, saveSeat } from '@/lib/storage';
import { VideoTile } from './VideoTile';

export function PreJoin({ code, onJoined }: { code: string; onJoined: (session: CallSession) => void }) {
  const [name, setName] = useState('');
  const [media, setMedia] = useState<LocalMedia | null>(null);
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(true);
  const [blocked, setBlocked] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [returning, setReturning] = useState(false);
  const handedOver = useRef(false);

  useEffect(() => {
    const seat = readSeat(code);
    setName(seat?.name ?? '');
    setReturning(Boolean(seat));
    getMeeting(code)
      .then((meeting) => {
        if (meeting.full && !seat) setBlocked('Room is full. Only two people can join.');
      })
      .catch((e) => setBlocked(e.message));
  }, [code]);

  useEffect(() => {
    if (blocked) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    handedOver.current = false;
    void getLocalMedia().then((result) => {
      if (cancelled) return stopMedia(result.stream);
      stream = result.stream;
      setMedia(result);
    });
    return () => {
      cancelled = true;
      if (stream && !handedOver.current) stopMedia(stream);
    };
  }, [blocked]);

  useEffect(() => {
    media?.stream.getAudioTracks().forEach((t) => (t.enabled = mic));
    media?.stream.getVideoTracks().forEach((t) => (t.enabled = cam));
  }, [media, mic, cam]);

  async function join(event: React.FormEvent) {
    event.preventDefault();
    if (!media) return;
    setBusy(true);
    setError('');
    try {
      const result = await joinMeeting(code, { name: name.trim(), token: readSeat(code)?.token, hostKey: readHostKey(code) });
      saveSeat(code, { token: result.token, name: name.trim() });
      handedOver.current = true;
      onJoined(new CallSession({ code, join: result, stream: media.stream, mic, cam }));
    } catch (e) {
      const failure = e as Error & { code?: string };
      if (failure.code === 'unauthorized') clearSeat(code);
      setError(failure.message);
      setBusy(false);
    }
  }

  if (blocked) {
    return (
      <main className="center">
        <section className="card">
          <h1>{blocked}</h1>
          <button onClick={() => window.location.reload()}>Try again</button>
          <Link href="/">Back to home</Link>
        </section>
      </main>
    );
  }

  const hasAudio = Boolean(media?.stream.getAudioTracks().length);
  const hasVideo = Boolean(media?.stream.getVideoTracks().length);

  return (
    <main className="center">
      <section className="card wide">
        <h1>{returning ? 'Rejoin the call' : 'Ready to join?'}</h1>
        <VideoTile testId="preview" stream={media?.stream ?? null} label={name || 'You'} showVideo={cam && hasVideo} muted mirrored />
        {!media && <p className="muted">Asking for your camera and microphone…</p>}
        {media?.problem && <p className="warning" role="status">{media.problem}</p>}
        <div className="row">
          <button type="button" onClick={() => setMic(!mic)} disabled={!hasAudio} aria-pressed={!mic}>
            {mic && hasAudio ? 'Mic on' : 'Mic off'}
          </button>
          <button type="button" onClick={() => setCam(!cam)} disabled={!hasVideo} aria-pressed={!cam}>
            {cam && hasVideo ? 'Camera on' : 'Camera off'}
          </button>
        </div>
        <form className="row" onSubmit={join}>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Your name" aria-label="Your name" autoFocus />
          <button className="primary" type="submit" disabled={!media || !name.trim() || busy}>
            {busy ? 'Joining…' : 'Join'}
          </button>
        </form>
        {error && <p className="error" role="alert">{error}</p>}
      </section>
    </main>
  );
}
