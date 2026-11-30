import { authorizeModule } from "@/lib/auth/rights-authorization";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

const NO_STORE = { "Cache-Control": "no-store" };
const PRODUCT_STATUSES = ["all", "active", "inactive"] as const;

type ProductStatus = (typeof PRODUCT_STATUSES)[number];
type ProductStatusCounts = { all: number; active: number; inactive: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isProductStatus(value: string): value is ProductStatus {
  return PRODUCT_STATUSES.some((status) => status === value);
}

function isSafeCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function sanitizeSearch(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N} .&/'-]/gu, " ")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 100);
}

function errorResponse(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: NO_STORE });
}

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const authorization = await authorizeModule("PRODUCT");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }

  const url = new URL(request.url);
  const search = sanitizeSearch(url.searchParams.get("search") ?? "");
  const requestedStatus = url.searchParams.get("status") ??
    (authorization.actor.role === "user" ? "active" : "all");

  if (!isProductStatus(requestedStatus)) {
    return errorResponse("Invalid product list filters.", 400);
  }
  if (authorization.actor.role === "user" && requestedStatus !== "active") {
    return errorResponse("Only active products are available to your account.", 403);
  }

  try {
    const supabase = getSupabaseAdminClient();
    const adminColumns = authorization.actor.role !== "user";
    let query = supabase
      .from(adminColumns ? "product" : "v_active_products")
      .select(adminColumns
        ? "prodcode, description, unit, is_deleted, stamp"
        : "prodcode, description, unit");

    if (adminColumns) {
      if (requestedStatus === "active") query = query.eq("is_deleted", false);
      if (requestedStatus === "inactive") query = query.eq("is_deleted", true);
    }
    if (search) {
      query = query.or(
        `prodcode.ilike.*${search}*,description.ilike.*${search}*`,
      );
    }

    const { data: productRows, error: productError } =
      await query.order("prodcode", { ascending: true });

    if (productError || !Array.isArray(productRows)) {
      console.error("Product list query failed.", {
        code: productError?.code,
        validData: Array.isArray(productRows),
      });
      return errorResponse("Could not load products. Please try again.", 502);
    }

    const productCodes = productRows
      .map((row) => isRecord(row) && typeof row.prodcode === "string"
        ? row.prodcode
        : null)
      .filter((value): value is string => value !== null);

    let priceQuery = supabase
      .from("pricehist")
      .select("prodcode, effdate, unitprice")
      .order("effdate", { ascending: false });
    if (productCodes.length > 0) {
      priceQuery = priceQuery.in("prodcode", productCodes);
    } else {
      priceQuery = priceQuery.limit(0);
    }
    const { data: priceRows, error: priceError } = await priceQuery;
    if (priceError || !Array.isArray(priceRows)) {
      console.error("Product price query failed.", {
        code: priceError?.code,
        validData: Array.isArray(priceRows),
      });
      return errorResponse("Could not load current prices. Please try again.", 502);
    }

    const currentPrices = new Map<string, number | null>();
    for (const row of priceRows) {
      if (!isRecord(row) || typeof row.prodcode !== "string") continue;
      if (currentPrices.has(row.prodcode)) continue;
      const unitPrice = typeof row.unitprice === "number"
        ? row.unitprice
        : typeof row.unitprice === "string"
          ? Number(row.unitprice)
          : null;
      currentPrices.set(
        row.prodcode,
        unitPrice !== null && Number.isFinite(unitPrice) ? unitPrice : null,
      );
    }

    const products = productRows.map((row) => {
      if (!isRecord(row) || typeof row.prodcode !== "string") return null;
      const product: Record<string, unknown> = {
        prodcode: row.prodcode,
        description: typeof row.description === "string" ? row.description : null,
        unit: typeof row.unit === "string" ? row.unit : null,
        currentPrice: currentPrices.get(row.prodcode) ?? null,
      };
      if (adminColumns) {
        product.is_deleted = typeof row.is_deleted === "boolean"
          ? row.is_deleted
          : false;
        product.stamp = typeof row.stamp === "string" ? row.stamp : null;
      }
      return product;
    }).filter((row) => row !== null);

    let statusCounts: ProductStatusCounts | null = null;
    if (adminColumns) {
      const countQuery = () => supabase
        .from("product")
        .select("prodcode", { count: "exact", head: true });
      const [allCount, activeCount, inactiveCount] = await Promise.all([
        countQuery(),
        countQuery().eq("is_deleted", false),
        countQuery().eq("is_deleted", true),
      ]);
      if (
        allCount.error ||
        activeCount.error ||
        inactiveCount.error ||
        !isSafeCount(allCount.count) ||
        !isSafeCount(activeCount.count) ||
        !isSafeCount(inactiveCount.count)
      ) {
        console.error("Product status counts query failed.", {
          all: allCount.error?.code,
          active: activeCount.error?.code,
          inactive: inactiveCount.error?.code,
        });
        return errorResponse("Could not load product status counts.", 502);
      }
      statusCounts = {
        all: allCount.count,
        active: activeCount.count,
        inactive: inactiveCount.count,
      };
    }

    return Response.json(
      {
        products,
        status: requestedStatus,
        statusCounts,
        permissions: {
          showAdminColumns: adminColumns,
        },
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error(
      "Product list service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Product list is temporarily unavailable.", 503);
  }
}
