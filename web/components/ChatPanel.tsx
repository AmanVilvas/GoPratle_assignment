'use client';

import { useEffect, useRef, useState } from 'react';
import type { ChatMessage } from '@/lib/api';

interface Props {
  messages: ChatMessage[];
  selfId: string;
  online: boolean;
  onSend: (text: string) => Promise<boolean>;
}

export function ChatPanel({ messages, selfId, online, onSend }: Props) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const end = useRef<HTMLLIElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [messages.length]);

  async function send(event: React.FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    const ok = await onSend(text);
    setSending(false);
    setFailed(!ok);
    if (ok) setDraft(''); // otherwise keep it so nothing typed is lost
  }

  return (
    <aside className="chat" aria-label="Chat">
      <ul>
        {messages.length === 0 && <li className="muted">No messages yet.</li>}
        {messages.map((m) => (
          <li key={m.id} className={m.participantId === selfId ? 'mine' : ''}>
            <small>
              {m.participantId === selfId ? 'You' : m.name} · {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </small>
            <span>{m.text}</span>
          </li>
        ))}
        <li ref={end} aria-hidden />
      </ul>
      {failed && <p className="error" role="alert">Not sent. Press send to try again.</p>}
      <form className="row" onSubmit={send}>
        <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={1000} placeholder="Message" aria-label="Message" />
        <button type="submit" disabled={!online || sending || !draft.trim()}>Send</button>
      </form>
    </aside>
  );
}
