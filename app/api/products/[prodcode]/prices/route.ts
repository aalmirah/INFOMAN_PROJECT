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
const MAX_UNIT_PRICE = 99999999.99;

type RouteContext = { params: Promise<{ prodcode: string }> };
type PriceAction = "add" | "edit" | "delete" | "restore";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorResponse(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: NO_STORE });
}

function isValidEffectiveDate(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value.startsWith("0000")
  ) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value;
}

function parseUnitPrice(value: unknown): string | null {
  const text = typeof value === "number" && Number.isFinite(value)
    ? String(value)
    : typeof value === "string"
      ? value.trim()
      : "";
  if (!/^(?:\d{1,8}(?:\.\d{1,2})?|\.\d{1,2})$/.test(text)) return null;
  const amount = Number(text);
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_UNIT_PRICE) {
    return null;
  }
  return amount.toFixed(2);
}

function getActorName(value: string): string | null {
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

async function getProductCode(context: RouteContext): Promise<string | null> {
  const { prodcode } = await context.params;
  const code = prodcode.trim();
  return code && Array.from(code).length <= 6 ? code : null;
}

function priceMutationError(
  error: { code?: string } | null,
  action: PriceAction,
): Response {
  console.error(`Price History ${action} failed.`, { code: error?.code });
  if (error?.code === "23505") {
    return errorResponse(
      "A price record already exists for that Product and Effective Date.",
      409,
    );
  }
  if (error?.code === "22023" || error?.code === "23514") {
    return errorResponse("Invalid Price History fields.", 400);
  }
  return errorResponse(`Could not ${action} price. Please try again.`, 502);
}

async function mutatePrice(
  action: PriceAction,
  prodcode: string,
  sourceEffDate: string | null,
  targetEffDate: string | null,
  unitPrice: string | null,
  actorName: string,
): Promise<Response> {
  try {
    const { data, error } = await getSupabaseAdminClient().rpc(
      "mutate_pricehist_with_actor",
      {
        p_action: action,
        p_prodcode: prodcode,
        p_source_effdate: sourceEffDate,
        p_target_effdate: targetEffDate,
        p_unit_price: unitPrice,
        p_actor_name: actorName,
      },
    );

    if (error) return priceMutationError(error, action);
    if (data === false) {
      return errorResponse(
        action === "restore"
          ? "Product or inactive price record not found."
          : "Product or active price record not found.",
        404,
      );
    }
    if (data !== true) {
      console.error(`Price History ${action} RPC returned an invalid result.`);
      return errorResponse(`Could not ${action} price. Please try again.`, 502);
    }
    return Response.json({ success: true }, { headers: NO_STORE });
  } catch (error) {
    console.error(
      `Price History ${action} service is unavailable.`,
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse(`Could not ${action} price. Please try again.`, 503);
  }
}

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: RouteContext,
): Promise<Response> {
  const authorization = await authorizeModule("PRODUCT");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }
  const prodcode = await getProductCode(context);
  if (!prodcode) return errorResponse("Invalid Product Code.", 400);

  try {
    const supabase = getSupabaseAdminClient();
    const showAdminColumns = authorization.actor.role !== "user";
    const activeOnly = !showAdminColumns;
    const { data: product, error: productError } = await supabase
      .from(activeOnly ? "v_active_products" : "product")
      .select(activeOnly ? "prodcode" : "prodcode, is_deleted")
      .eq("prodcode", prodcode)
      .maybeSingle();
    if (productError) {
      console.error("Price History Product lookup failed.", {
        code: productError.code,
      });
      return errorResponse("Could not load Price History. Please try again.", 502);
    }
    if (!isRecord(product) || product.prodcode !== prodcode) {
      return errorResponse("Product not found.", 404);
    }

    let priceQuery = supabase
      .from("pricehist")
      .select(showAdminColumns
        ? "prodcode, effdate, unitprice, is_deleted, stamp"
        : "prodcode, effdate, unitprice")
      .eq("prodcode", prodcode)
      .order("effdate", { ascending: false });
    if (!showAdminColumns) {
      priceQuery = priceQuery.eq("is_deleted", false);
    }
    const { data: rows, error: priceError } = await priceQuery;
    if (priceError || !Array.isArray(rows)) {
      console.error("Price History list query failed.", {
        code: priceError?.code,
        validData: Array.isArray(rows),
      });
      return errorResponse("Could not load Price History. Please try again.", 502);
    }

    const prices: {
      effdate: string;
      unitprice: number;
      is_deleted?: boolean;
      stamp?: string | null;
    }[] = [];
    for (const row of rows) {
      if (
        !isRecord(row) ||
        typeof row.effdate !== "string" ||
        (showAdminColumns && typeof row.is_deleted !== "boolean") ||
        (typeof row.unitprice !== "number" && typeof row.unitprice !== "string")
      ) {
        console.error("Price History list returned an invalid row.");
        return errorResponse("Could not load Price History. Please try again.", 502);
      }
      const unitprice = Number(row.unitprice);
      if (!Number.isFinite(unitprice)) {
        console.error("Price History list returned an invalid price.");
        return errorResponse("Could not load Price History. Please try again.", 502);
      }
      const isDeleted = typeof row.is_deleted === "boolean" ? row.is_deleted : false;
      prices.push(showAdminColumns
        ? {
        effdate: row.effdate,
        unitprice,
        is_deleted: isDeleted,
        stamp: typeof row.stamp === "string" ? row.stamp : null,
        }
        : {
          effdate: row.effdate,
          unitprice,
        });
    }

    return Response.json(
      {
        prices,
        permissions: {
          showAdminColumns,
          canAdd: hasGrantedRight(authorization.rights, "products.price_add"),
          canEdit: hasGrantedRight(authorization.rights, "products.price_edit"),
          canDelete: hasGrantedRight(authorization.rights, "products.price_delete"),
          canRestore: authorization.actor.role !== "user" &&
            hasGrantedRight(authorization.rights, "products.price_delete"),
        },
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error(
      "Price History list service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Price History is temporarily unavailable.", 503);
  }
}

export async function POST(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Price creation request origin is not allowed.", 403);
  }
  const authorization = await authorizeRight("products.price_add");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }
  const actorName = getActorName(authorization.actor.name);
  if (!actorName) {
    return errorResponse("Could not verify the authenticated Price History identity.", 503);
  }
  const prodcode = await getProductCode(context);
  if (!prodcode) return errorResponse("Invalid Product Code.", 400);

  const body = await readJsonRequestBody(request);
  if (
    !isRecord(body) ||
    !isAllowedFields(body, ["effdate", "unitprice"], ["effdate", "unitprice"]) ||
    !isValidEffectiveDate(body.effdate)
  ) {
    return errorResponse("Enter a valid Effective Date and Unit Price.", 400);
  }
  const unitPrice = parseUnitPrice(body.unitprice);
  if (!unitPrice) return errorResponse("Unit Price must be greater than zero.", 400);

  return mutatePrice("add", prodcode, null, body.effdate, unitPrice, actorName);
}

export async function PATCH(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Price update request origin is not allowed.", 403);
  }
  const body = await readJsonRequestBody(request);
  if (!isRecord(body)) {
    return errorResponse("Invalid Price History action.", 400);
  }
  const action: "edit" | "restore" = body.action === "restore" ? "restore" : "edit";
  if (body.action !== undefined && action !== "restore") {
    return errorResponse("Unsupported Price History action.", 400);
  }
  const authorization = await authorizeRight(
    action === "restore" ? "products.price_delete" : "products.price_edit",
  );
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }
  if (action === "restore" && authorization.actor.role === "user") {
    return errorResponse("Only Admins and Superadmins can restore price records.", 403);
  }
  const actorName = getActorName(authorization.actor.name);
  if (!actorName) {
    return errorResponse("Could not verify the authenticated Price History identity.", 503);
  }
  const prodcode = await getProductCode(context);
  if (!prodcode) return errorResponse("Invalid Product Code.", 400);

  if (action === "restore") {
    if (
      !isAllowedFields(body, ["action", "effdate"], ["action", "effdate"]) ||
      !isValidEffectiveDate(body.effdate)
    ) {
      return errorResponse("Enter a valid Effective Date to restore.", 400);
    }
    return mutatePrice("restore", prodcode, body.effdate, null, null, actorName);
  }

  if (
    !isAllowedFields(
      body,
      ["sourceEffdate", "effdate", "unitprice"],
      ["sourceEffdate", "effdate", "unitprice"],
    ) ||
    !isValidEffectiveDate(body.sourceEffdate) ||
    !isValidEffectiveDate(body.effdate)
  ) {
    return errorResponse("Enter a valid original and new Effective Date.", 400);
  }
  const unitPrice = parseUnitPrice(body.unitprice);
  if (!unitPrice) return errorResponse("Unit Price must be greater than zero.", 400);

  return mutatePrice(
    "edit",
    prodcode,
    body.sourceEffdate,
    body.effdate,
    unitPrice,
    actorName,
  );
}

export async function DELETE(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Price deletion request origin is not allowed.", 403);
  }
  const authorization = await authorizeRight("products.price_delete");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }
  const actorName = getActorName(authorization.actor.name);
  if (!actorName) {
    return errorResponse("Could not verify the authenticated Price History identity.", 503);
  }
  const prodcode = await getProductCode(context);
  if (!prodcode) return errorResponse("Invalid Product Code.", 400);

  const body = await readJsonRequestBody(request);
  if (
    !isRecord(body) ||
    !isAllowedFields(body, ["effdate"], ["effdate"]) ||
    !isValidEffectiveDate(body.effdate)
  ) {
    return errorResponse("Enter a valid Effective Date.", 400);
  }

  return mutatePrice("delete", prodcode, body.effdate, null, null, actorName);
}
