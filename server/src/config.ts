export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface AppConfig {
  clientOrigins: string[];
  iceServers: IceServer[];
  rateLimit: boolean;
}

const STUN_ONLY: IceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];

export function loadConfig(env = process.env): AppConfig & { port: number; mongoUri: string } {
  return {
    port: Number(env.PORT ?? 4000),
    mongoUri: env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017/video-call',
    clientOrigins: (env.CLIENT_ORIGIN ?? 'http://localhost:3000').split(',').map((o) => o.trim().replace(/\/$/, '')),
    // JSON array in RTCIceServer format; add TURN entries here for strict networks.
    iceServers: env.ICE_SERVERS ? (JSON.parse(env.ICE_SERVERS) as IceServer[]) : STUN_ONLY,
    rateLimit: true,
  };
}
