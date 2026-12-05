import RegisterPage from "@/app/register/page";
import { AuthRouteModal } from "@/components/auth/auth-route-modal";

export default function RegisterModalPage() {
  return (
    <AuthRouteModal>
      <RegisterPage />
    </AuthRouteModal>
  );
}
