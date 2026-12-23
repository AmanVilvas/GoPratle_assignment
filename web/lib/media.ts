export interface LocalMedia {
  stream: MediaStream;
  problem: string | null;
}

function explain(error: unknown) {
  switch ((error as DOMException)?.name) {
    case 'NotAllowedError':
      return 'Permission was blocked. Allow it from the address bar, then reload.';
    case 'NotFoundError':
      return 'No device was found.';
    case 'NotReadableError':
      return 'The device is being used by another app.';
    default:
      return 'The device could not be started.';
  }
}

const AUDIO: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true };
const VIDEO: MediaTrackConstraints = { width: { ideal: 1280 }, height: { ideal: 720 } };

/** Camera and mic if possible, otherwise whichever one works, otherwise neither. */
export async function getLocalMedia(): Promise<LocalMedia> {
  if (!navigator.mediaDevices?.getUserMedia) {
    return { stream: new MediaStream(), problem: 'This browser cannot use camera or microphone here. You can still chat.' };
  }
  try {
    return { stream: await navigator.mediaDevices.getUserMedia({ audio: AUDIO, video: VIDEO }), problem: null };
  } catch (error) {
    for (const [constraints, missing] of [[{ audio: AUDIO }, 'camera'], [{ video: VIDEO }, 'microphone']] as const) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        return { stream, problem: `Joining without your ${missing}. ${explain(error)}` };
      } catch {
        /* try the next combination */
      }
    }
    return { stream: new MediaStream(), problem: `No camera or microphone. ${explain(error)} You can still join and chat.` };
  }
}

export const stopMedia = (stream: MediaStream) => stream.getTracks().forEach((track) => track.stop());
