import type { ReactNode } from "react";

export function AuthRouteModal({ children }: { children: ReactNode }) {
  return (
    <div className="auth-route-modal">
      <div className="auth-route-modal-content">{children}</div>
    </div>
  );
}
