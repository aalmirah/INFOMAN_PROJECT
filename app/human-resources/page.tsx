import ModulePage from "@/components/dashboard/module-page";
import DepartmentManagement from "@/components/human-resources/department-management";

export const dynamic = "force-dynamic";

export default function HumanResourcesPage() {
  return (
    <ModulePage code="HR" showRole title="Human Resources">
      <DepartmentManagement />
    </ModulePage>
  );
}
