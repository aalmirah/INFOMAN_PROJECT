import {
  authorizeModule,
  authorizeRight,
  hasGrantedRight,
} from "@/lib/auth/rights-authorization";
import {
  isSameOriginRequest,
  readJsonRequestBody,
} from "@/lib/user-management/request";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

const NO_STORE = { "Cache-Control": "no-store" };
const PRODUCT_STATUSES = ["all", "active", "inactive"] as const;
const PRODUCT_UNITS = ["pc", "ea", "mtr", "pkg", "ltr"] as const;

type ProductStatus = (typeof PRODUCT_STATUSES)[number];
type ProductUnit = (typeof PRODUCT_UNITS)[number];
type ProductStatusCounts = { all: number; active: number; inactive: number };
type ProductInput = {
  prodcode: string;
  description: string | null;
  unit: ProductUnit | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isProductStatus(value: string): value is ProductStatus {
  return PRODUCT_STATUSES.some((status) => status === value);
}

function isProductUnit(value: string): value is ProductUnit {
  return PRODUCT_UNITS.some((unit) => unit === value);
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

function getPhilippineCurrentDate(): string {
  const dateParts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const year = dateParts.find((part) => part.type === "year")?.value;
  const month = dateParts.find((part) => part.type === "month")?.value;
  const day = dateParts.find((part) => part.type === "day")?.value;
  if (!year || !month || !day) {
    throw new Error("Could not determine the Philippine current date.");
  }
  return `${year}-${month}-${day}`;
}

function getProductActorName(value: string): string | null {
  const name = value.trim();
  return name && name.toLowerCase() !== "authenticator" ? name : null;
}

function isAllowedFields(
  value: Record<string, unknown>,
  allowed: string[],
  required: string[],
): boolean {
  const keys = Object.keys(value);
  return keys.every((key) => allowed.includes(key)) &&
    required.every((key) => Object.hasOwn(value, key));
}

function parseProductInput(
  value: Record<string, unknown>,
  requiredFields: string[],
): ProductInput | null {
  if (
    !isAllowedFields(value, ["prodcode", "description", "unit"], requiredFields) ||
    typeof value.prodcode !== "string" ||
    (value.description !== undefined &&
      value.description !== null &&
      typeof value.description !== "string") ||
    (value.unit !== undefined && value.unit !== null && typeof value.unit !== "string")
  ) {
    return null;
  }

  const prodcode = value.prodcode.trim();
  const description = typeof value.description === "string"
    ? value.description.trim() || null
    : null;
  const rawUnit = typeof value.unit === "string" ? value.unit.trim() : "";
  const unit = rawUnit || null;

  if (
    !prodcode ||
    Array.from(prodcode).length > 6 ||
    (description !== null && Array.from(description).length > 30) ||
    (unit !== null && !isProductUnit(unit))
  ) {
    return null;
  }

  return {
    prodcode,
    description,
    unit,
  };
}

function productMutationError(
  error: { code?: string } | null,
  action: "creation" | "edit" | "delete" | "restore",
): Response {
  console.error(`Product ${action} failed.`, { code: error?.code });
  if (error?.code === "23505") {
    return errorResponse("A product with that code already exists.", 409);
  }
  if (error?.code === "22023") {
    return errorResponse("Invalid product fields.", 400);
  }
  const actionLabel = action === "creation"
    ? "add"
    : action === "edit"
      ? "edit"
      : action;
  return errorResponse(`Could not ${actionLabel} product. Please try again.`, 502);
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

    const currentDate = getPhilippineCurrentDate();
    let priceQuery = supabase
      .from("pricehist")
      .select("prodcode, effdate, unitprice")
      .eq("is_deleted", false)
      .lte("effdate", currentDate)
      .order("prodcode", { ascending: true })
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
          canAdd: hasGrantedRight(authorization.rights, "products.add"),
          canEdit: hasGrantedRight(authorization.rights, "products.edit"),
          canDelete: hasGrantedRight(authorization.rights, "products.delete"),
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

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Product creation request origin is not allowed.", 403);
  }

  const authorization = await authorizeRight("products.add");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }
  const actorName = getProductActorName(authorization.actor.name);
  if (!actorName) {
    return errorResponse("Could not verify the authenticated Product identity.", 503);
  }

  const body = await readJsonRequestBody(request);
  if (!isRecord(body)) {
    return errorResponse("Invalid product fields.", 400);
  }
  const product = parseProductInput(body, ["prodcode"]);
  if (!product) {
    return errorResponse(
      "Enter a Product Code up to 6 characters, a Description up to 30 characters, and a valid Unit.",
      400,
    );
  }

  try {
    const { data, error } = await getSupabaseAdminClient().rpc(
      "mutate_product_with_actor",
      {
        p_action: "add",
        p_prodcode: product.prodcode,
        p_actor_name: actorName,
        p_description: product.description,
        p_unit: product.unit,
      },
    );

    if (error) return productMutationError(error, "creation");
    if (data !== true) {
      console.error("Product creation RPC returned an invalid result.");
      return errorResponse("Could not add product. Please try again.", 502);
    }

    return Response.json({ success: true }, { status: 201, headers: NO_STORE });
  } catch (error) {
    console.error(
      "Product creation service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Could not add product. Please try again.", 503);
  }
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Product update request origin is not allowed.", 403);
  }

  const body = await readJsonRequestBody(request);
  if (!isRecord(body) || typeof body.action !== "string") {
    return errorResponse("Invalid product action.", 400);
  }
  const action = body.action;
  if (action !== "edit" && action !== "delete" && action !== "restore") {
    return errorResponse("Unsupported product action.", 400);
  }

  const rightCode = action === "edit" ? "products.edit" : "products.delete";
  const authorization = await authorizeRight(rightCode);
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }
  const actorName = getProductActorName(authorization.actor.name);
  if (!actorName) {
    return errorResponse("Could not verify the authenticated Product identity.", 503);
  }
  if (action === "restore" && authorization.actor.role === "user") {
    return errorResponse("Only Admins can restore products.", 403);
  }

  if (
    typeof body.prodcode !== "string" ||
    !body.prodcode.trim() ||
    Array.from(body.prodcode.trim()).length > 6
  ) {
    return errorResponse("Invalid Product Code.", 400);
  }
  const prodcode = body.prodcode.trim();

  let product: ProductInput | null = null;
  if (action === "edit") {
    if (
      !isAllowedFields(
        body,
        ["action", "prodcode", "description", "unit"],
        ["action", "prodcode", "description", "unit"],
      )
    ) {
      return errorResponse("Invalid product fields.", 400);
    }
    product = parseProductInput(
      {
        prodcode: body.prodcode,
        description: body.description,
        unit: body.unit,
      },
      ["prodcode", "description", "unit"],
    );
    if (!product) {
      return errorResponse(
        "Enter a Product Code up to 6 characters, a Description up to 30 characters, and a valid Unit.",
        400,
      );
    }
  } else if (Object.keys(body).length !== 2) {
    return errorResponse("Invalid product action fields.", 400);
  }

  try {
    const { data, error } = await getSupabaseAdminClient().rpc(
      "mutate_product_with_actor",
      {
        p_action: action,
        p_prodcode: prodcode,
        p_actor_name: actorName,
        p_description: product?.description ?? null,
        p_unit: product?.unit ?? null,
      },
    );

    if (error) return productMutationError(error, action);
    if (data === false) {
      return errorResponse("Product not found or no longer in that state.", 404);
    }
    if (data !== true) {
      console.error(`Product ${action} RPC returned an invalid result.`);
      return errorResponse(`Could not ${action} product. Please try again.`, 502);
    }

    return Response.json({ success: true }, { headers: NO_STORE });
  } catch (error) {
    console.error(
      `Product ${action} service is unavailable.`,
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse(`Could not ${action} product. Please try again.`, 503);
  }
}
