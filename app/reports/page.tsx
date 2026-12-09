import ModulePage from "@/components/dashboard/module-page";
import ReportsDashboard from "@/components/reports/reports-dashboard";

export const dynamic = "force-dynamic";

export default function ReportsPage() {
  return (
    <ModulePage code="REPORTS">
      <ReportsDashboard />
    </ModulePage>
  );
}
