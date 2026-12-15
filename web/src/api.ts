export type Role = "admin" | "member";
export type User = { id: number; email: string; name: string; role: Role };
export type Room = { id: number; name: string; floor: number; capacity: number };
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
  /** Shared by the bookings of one weekly repeat; null for a single booking. */
  seriesId?: number | null;
  /** "admin" when an admin cancelled someone else's booking: the room is free, the owner still sees it. */
  cancelledBy?: "admin" | null;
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

/** "Tuesday" for "2026-12-22". */
export function weekday(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
}
