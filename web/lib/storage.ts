/** Seat token lives per tab (survives refresh); the host key lives per browser. */
export interface Seat {
  token: string;
  name: string;
}

export function readSeat(code: string): Seat | null {
  try {
    return JSON.parse(sessionStorage.getItem(`seat:${code}`) ?? 'null');
  } catch {
    return null;
  }
}
export const saveSeat = (code: string, seat: Seat) => sessionStorage.setItem(`seat:${code}`, JSON.stringify(seat));
export const clearSeat = (code: string) => sessionStorage.removeItem(`seat:${code}`);
export const readHostKey = (code: string) => localStorage.getItem(`host:${code}`) ?? undefined;
export const saveHostKey = (code: string, key: string) => localStorage.setItem(`host:${code}`, key);
