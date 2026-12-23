'use client';

import { useEffect, useRef } from 'react';

interface Props {
  stream: MediaStream | null;
  label: string;
  showVideo: boolean;
  muted?: boolean;
  mirrored?: boolean;
  micOff?: boolean;
  className?: string;
  testId: string;
}

export function VideoTile({ stream, label, showVideo, muted, mirrored, micOff, className, testId }: Props) {
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    if (video.srcObject !== stream) video.srcObject = stream;
    void video.play().catch(() => {});
  });

  return (
    <figure className={`tile ${className ?? ''}`}>
      {/* The element stays mounted when the camera is off so audio keeps playing. */}
      <video ref={ref} data-testid={testId} autoPlay playsInline muted={muted}
        className={`${mirrored ? 'mirrored' : ''} ${showVideo ? '' : 'hidden'}`} />
      {!showVideo && <span className="avatar">{label.slice(0, 1).toUpperCase()}</span>}
      <figcaption>
        {label}
        {micOff && ' · muted'}
      </figcaption>
    </figure>
  );
}
