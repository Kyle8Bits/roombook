export type Role = "admin" | "member";
export type User = { id: number; email: string; name: string; role: Role };
/** A room; it can be booked between openTime and closeTime ("H:MM"), for at most maxMinutes (null: no limit). */
export type Room = { id: number; name: string; floor: number; capacity: number; openTime: string; closeTime: string; maxMinutes: number | null };
export type Booking = {
  id: number;
  roomId?: number;
  roomName?: string;
  date: string;
  start: string;
  end: string;
  userId: number;
  userName: string;
  userEmail?: string;
  /** All bookings (admins) only: the booking lies outside its room's current opening hours. */
  outsideHours?: boolean;
};

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Calls the API with the session cookie; throws ApiError with the server's message on failure. */
export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: "same-origin",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status}).`);
  return data as T;
}

export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
