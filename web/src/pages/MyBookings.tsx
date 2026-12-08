import { BookingList } from "./BookingList";

export function MyBookings() {
  return (
    <section>
      <h1>My bookings</h1>
      <BookingList path="/bookings/mine" showWho={false} emptyText="You have no bookings." />
    </section>
  );
}
