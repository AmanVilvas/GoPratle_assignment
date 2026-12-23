'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { CallRoom } from '@/components/CallRoom';
import { PreJoin } from '@/components/PreJoin';
import { CallSession } from '@/lib/call';

export default function MeetingPage() {
  const { code } = useParams<{ code: string }>();
  const [session, setSession] = useState<CallSession | null>(null);
  const [outcome, setOutcome] = useState<{ title: string; canRejoin: boolean } | null>(null);

  if (outcome) {
    return (
      <main className="center">
        <section className="card">
          <h1>{outcome.title}</h1>
          {outcome.canRejoin && (
            <button className="primary" onClick={() => setOutcome(null)}>Rejoin</button>
          )}
          <Link href="/">Back to home</Link>
        </section>
      </main>
    );
  }

  if (!session) return <PreJoin code={code} onJoined={setSession} />;

  return (
    <CallRoom
      code={code}
      session={session}
      onExit={(title, canRejoin) => {
        setSession(null);
        setOutcome({ title, canRejoin });
      }}
    />
  );
}
