import { BookingList } from "./BookingList";

export function AllBookings() {
  return (
    <section>
      <h1>All bookings</h1>
      <BookingList path="/bookings" showWho emptyText="There are no bookings yet." />
    </section>
  );
}
