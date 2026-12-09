import ModulePage from "@/components/dashboard/module-page";
import SalesList from "@/components/sales/sales-list";

export const dynamic = "force-dynamic";

export default function SalesPage() {
  return (
    <ModulePage
      code="SALES"
      showRole
      title="Sales Management"
    >
      <SalesList />
    </ModulePage>
  );
}
