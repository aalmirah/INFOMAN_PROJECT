import ModulePage from "@/components/dashboard/module-page";
import CustomerList from "@/components/customers/customer-list";

export const dynamic = "force-dynamic";

export default function CustomersPage() {
  return (
    <ModulePage
      code="CUSTOMER"
      showRole
      title="Customer Management"
    >
      <CustomerList />
    </ModulePage>
  );
}
