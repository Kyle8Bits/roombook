import type { ReactNode } from "react";
import { NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "./auth";
import { AllBookings } from "./pages/AllBookings";
import { MyBookings } from "./pages/MyBookings";
import { RoomPage } from "./pages/RoomPage";
import { Rooms } from "./pages/Rooms";
import { SignIn } from "./pages/SignIn";

function Protected({ children, admin = false }: { children: ReactNode; admin?: boolean }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <p className="muted">Loading…</p>;
  if (!user) return <Navigate to="/signin" replace state={{ from: location.pathname + location.search }} />;
  if (admin && user.role !== "admin") return <p role="alert">This page is for admins only.</p>;
  return <>{children}</>;
}

export function App() {
  const { user, signOut } = useAuth();
  return (
    <>
      <header className="top">
        <strong>Roombook</strong>
        {user && (
          <nav aria-label="Main">
            <NavLink to="/rooms">Rooms</NavLink>
            <NavLink to="/my-bookings">My bookings</NavLink>
            {user.role === "admin" && <NavLink to="/all-bookings">All bookings</NavLink>}
            <span className="muted">{user.email}</span>
            <button type="button" onClick={() => signOut()}>
              Sign out
            </button>
          </nav>
        )}
      </header>
      <main>
        <Routes>
          <Route path="/signin" element={<SignIn />} />
          <Route path="/rooms" element={<Protected><Rooms /></Protected>} />
          <Route path="/rooms/:id" element={<Protected><RoomPage /></Protected>} />
          <Route path="/my-bookings" element={<Protected><MyBookings /></Protected>} />
          <Route path="/all-bookings" element={<Protected admin><AllBookings /></Protected>} />
          <Route path="*" element={<Navigate to="/rooms" replace />} />
        </Routes>
      </main>
    </>
  );
}
