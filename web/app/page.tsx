'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { API_URL, createMeeting } from '@/lib/api';
import { saveHostKey } from '@/lib/storage';

export default function Home() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState('');
  const [link, setLink] = useState('');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setReady(true);
    void fetch(`${API_URL}/health`).catch(() => {}); // wake a sleeping server early
  }, []);

  async function start() {
    setBusy(true);
    setError('');
    const timer = setTimeout(() => setSlow(true), 3_000);
    try {
      const { code, hostKey } = await createMeeting();
      saveHostKey(code, hostKey);
      router.push(`/m/${code}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    } finally {
      clearTimeout(timer);
      setSlow(false);
    }
  }

  function open(event: React.FormEvent) {
    event.preventDefault();
    const code = link.trim().split('/').filter(Boolean).pop();
    if (code) router.push(`/m/${encodeURIComponent(code)}`);
  }

  return (
    <main className="center">
      <section className="card">
        <h1>Pairline</h1>
        <p className="muted">Video calls for exactly two people. Create a meeting and share its link.</p>
        <button className="primary" onClick={start} disabled={!ready || busy}>
          {busy ? 'Creating…' : 'New meeting'}
        </button>
        {slow && <p className="muted">The server is waking up. This can take up to a minute.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <form className="row" onSubmit={open}>
          <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="Or paste an invite link" aria-label="Invite link" disabled={!ready} />
          <button type="submit" disabled={!link.trim()}>Open</button>
        </form>
      </section>
    </main>
  );
}
