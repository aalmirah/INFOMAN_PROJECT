import ModulePage from "@/components/dashboard/module-page";
import ProductList from "@/components/products/product-list";

export const dynamic = "force-dynamic";

export default function ProductsPage() {
  return (
    <ModulePage
      code="PRODUCT"
      showRole
      title="Product Management"
    >
      <ProductList />
    </ModulePage>
  );
}
