import LoginPage from "@/app/login/page";
import { AuthRouteModal } from "@/components/auth/auth-route-modal";

export default function LoginModalPage() {
  return (
    <AuthRouteModal>
      <LoginPage />
    </AuthRouteModal>
  );
}
