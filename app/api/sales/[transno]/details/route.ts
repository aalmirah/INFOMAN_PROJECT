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
const MAX_QUANTITY = 99999999.99;
const DETAIL_STATUSES = ["all", "active", "inactive"] as const;
type DetailStatus = (typeof DETAIL_STATUSES)[number];
type MutationAction = "add" | "edit" | "delete" | "restore";
type RouteContext = { params: Promise<{ transno: string }> };

type DetailRow = {
  transno: string;
  salesdate: string | null;
  custname: string;
  employeename: string;
  sale_is_deleted: boolean;
  prodcode: string | null;
  product_description: string | null;
  quantity: number | string | null;
  unitprice: number | string | null;
  line_total: number | string | null;
  sale_total: number | string | null;
  has_missing_active_price: boolean;
  is_deleted: boolean | null;
  stamp: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorResponse(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: NO_STORE });
}

function isDetailStatus(value: string): value is DetailStatus {
  return DETAIL_STATUSES.some((status) => status === value);
}

function parseDecimal(value: unknown): string | null {
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    (typeof value === "number" && !Number.isFinite(value))
  ) {
    return null;
  }
  const text = String(value).trim();
  return /^-?\d+(?:\.\d+)?$/.test(text) ? text : null;
}

function isDetailRow(value: unknown): value is DetailRow {
  if (
    !isRecord(value) ||
    typeof value.transno !== "string" ||
    (typeof value.salesdate !== "string" && value.salesdate !== null) ||
    typeof value.custname !== "string" ||
    typeof value.employeename !== "string" ||
    typeof value.sale_is_deleted !== "boolean" ||
    (typeof value.prodcode !== "string" && value.prodcode !== null) ||
    (typeof value.product_description !== "string" &&
      value.product_description !== null) ||
    (typeof value.quantity !== "number" &&
      typeof value.quantity !== "string" &&
      value.quantity !== null) ||
    (typeof value.unitprice !== "number" &&
      typeof value.unitprice !== "string" &&
      value.unitprice !== null) ||
    (typeof value.line_total !== "number" &&
      typeof value.line_total !== "string" &&
      value.line_total !== null) ||
    (typeof value.sale_total !== "number" &&
      typeof value.sale_total !== "string" &&
      value.sale_total !== null) ||
    typeof value.has_missing_active_price !== "boolean" ||
    (typeof value.is_deleted !== "boolean" && value.is_deleted !== null) ||
    (typeof value.stamp !== "string" && value.stamp !== null)
  ) {
    return false;
  }
  return true;
}

function isProductOption(value: unknown): value is {
  prodcode: string;
  description: string | null;
  unit: string | null;
  unitprice: number | string | null;
} {
  return isRecord(value) &&
    typeof value.prodcode === "string" &&
    (typeof value.description === "string" || value.description === null) &&
    (typeof value.unit === "string" || value.unit === null) &&
    (typeof value.unitprice === "number" ||
      typeof value.unitprice === "string" ||
      value.unitprice === null);
}

function parseQuantity(value: unknown): string | null {
  const text = typeof value === "number" && Number.isFinite(value)
    ? String(value)
    : typeof value === "string"
      ? value.trim()
      : "";
  if (!/^(?:\d{1,8}(?:\.\d{1,2})?|\.\d{1,2})$/.test(text)) return null;
  const amount = Number(text);
  if (!Number.isFinite(amount) || amount < 0 || amount > MAX_QUANTITY) {
    return null;
  }
  return amount.toFixed(2);
}

function parseProductCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const productCode = value.trim();
  return productCode.length > 0 && Array.from(productCode).length <= 6
    ? productCode
    : null;
}

function hasExpectedFields(
  value: Record<string, unknown>,
  expected: string[],
): boolean {
  return Object.keys(value).length === expected.length &&
    expected.every((field) => Object.hasOwn(value, field));
}

async function getTransactionNumber(
  context: RouteContext,
): Promise<string | null> {
  const { transno } = await context.params;
  const transactionNumber = transno.trim();
  return /^TR\d{6}$/.test(transactionNumber) ? transactionNumber : null;
}

function getActorName(value: string): string | null {
  const name = value.trim();
  return name && name.toLowerCase() !== "authenticator" ? name : null;
}

function mutationError(error: { code?: string; message?: string } | null): Response {
  console.error("Sales Detail mutation failed.", { code: error?.code });
  if (error?.code === "23505") {
    return errorResponse(
      "A detail line already exists for this transaction and product. Restore the existing line if it is inactive.",
      409,
    );
  }
  if (error?.code === "23503") {
    return errorResponse("The transaction or product was not found.", 404);
  }
  if (error?.code === "23514") {
    return errorResponse("The sale or product is inactive.", 409);
  }
  if (error?.code === "22023") {
    if (error.message?.toLowerCase().includes("historical price")) {
      return errorResponse(
        "No eligible historical price is available for this Sales transaction.",
        409,
      );
    }
    return errorResponse("Invalid Sales Detail fields.", 400);
  }
  return errorResponse("Could not save the Sales Detail. Please try again.", 502);
}

async function mutateDetail(
  action: MutationAction,
  transactionNumber: string,
  productCode: string,
  quantity: string | null,
  authorization: {
    actor: {
      authUserId: string;
      name: string;
    };
  },
): Promise<Response> {
  const actorName = getActorName(authorization.actor.name);
  if (!actorName || Array.from(actorName).length > 30) {
    return errorResponse(
      "Could not verify an audit identity that fits the Sales Detail stamp.",
      503,
    );
  }

  try {
    const { data, error } = await getSupabaseAdminClient().rpc(
      "mutate_salesdetail_with_actor",
      {
        p_action: action,
        p_transno: transactionNumber,
        p_prodcode: productCode,
        p_quantity: quantity,
        p_auth_user_id: authorization.actor.authUserId,
        p_actor_name: actorName,
      },
    );
    if (error) return mutationError(error);
    if (data === false) {
      return errorResponse(
        "The detail line was not found or its status has changed.",
        404,
      );
    }
    if (data !== true) {
      console.error("Sales Detail mutation RPC returned an invalid result.");
      return errorResponse("Could not save the Sales Detail. Please try again.", 502);
    }
    return Response.json(
      { success: true, action, prodCode: productCode },
      { status: action === "add" ? 201 : 200, headers: NO_STORE },
    );
  } catch (error) {
    console.error(
      "Sales Detail mutation service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Could not save the Sales Detail. Please try again.", 503);
  }
}

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const authorization = await authorizeModule("SALES");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }
  if (!hasGrantedRight(authorization.rights, "sales.sale_detail_view")) {
    return errorResponse("You do not have permission to view Sales Details.", 403);
  }

  const transactionNumber = await getTransactionNumber(context);
  if (!transactionNumber) {
    return errorResponse("Invalid transaction number.", 400);
  }

  const isAdmin = authorization.actor.role !== "user";
  const url = new URL(request.url);
  const defaultStatus = isAdmin ? "all" : "active";
  const requestedStatus = url.searchParams.get("status") ?? defaultStatus;
  if (!isDetailStatus(requestedStatus)) {
    return errorResponse("Invalid Sales Detail filter.", 400);
  }
  if (!isAdmin && requestedStatus !== "active") {
    return errorResponse("Only active detail lines are available to your account.", 403);
  }

  try {
    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase.rpc(
      "salesdetail_list_with_totals",
      {
        p_transno: transactionNumber,
        p_status: isAdmin ? "all" : "active",
        p_include_inactive_sale: isAdmin,
      },
    );
    if (error || !Array.isArray(data)) {
      console.error("Sales Detail list query failed.", {
        code: error?.code,
        validData: Array.isArray(data),
      });
      return errorResponse("Could not load Sales Details. Please try again.", 502);
    }
    if (data.length === 0 || !data.every(isDetailRow)) {
      if (data.length === 0) {
        return errorResponse("Sales transaction not found.", 404);
      }
      console.error("Sales Detail list RPC returned invalid rows.");
      return errorResponse("Could not load Sales Details. Please try again.", 502);
    }

    const rows = data as DetailRow[];
    const first = rows[0];
    if (rows.some((row) =>
      row.transno !== first.transno ||
      row.salesdate !== first.salesdate ||
      row.sale_is_deleted !== first.sale_is_deleted ||
      row.sale_total !== first.sale_total ||
      row.has_missing_active_price !== first.has_missing_active_price
    )) {
      console.error("Sales Detail list RPC returned inconsistent totals.");
      return errorResponse("Could not load Sales Details. Please try again.", 502);
    }

    const allDetails = rows.filter((row) => row.prodcode !== null);
    if (!isAdmin && allDetails.some((row) => row.is_deleted !== false)) {
      console.error("Sales Detail list returned inactive rows to a User.");
      return errorResponse("Could not load Sales Details. Please try again.", 502);
    }
    const visibleDetails = isAdmin
      ? allDetails.filter((row) =>
        requestedStatus === "all" ||
        (requestedStatus === "active" && row.is_deleted === false) ||
        (requestedStatus === "inactive" && row.is_deleted === true)
      )
      : allDetails;

    const total = parseDecimal(first.sale_total);
    const totalUnavailable = first.sale_total === null ||
      first.has_missing_active_price ||
      total === null;
    const canMutate = !first.sale_is_deleted;
    const permissions = {
      showAdminColumns: isAdmin,
      canAdd: canMutate && hasGrantedRight(authorization.rights, "sales.sale_detail_add"),
      canEdit: canMutate && hasGrantedRight(authorization.rights, "sales.sale_detail_edit"),
      canDelete: canMutate && hasGrantedRight(authorization.rights, "sales.sale_detail_delete"),
      canRestore: canMutate && isAdmin,
    };

    const products: {
      prodCode: string;
      description: string;
      unit: string | null;
    unitPrice: string | null;
    }[] = [];
    if (permissions.canAdd) {
      const { data: options, error: optionsError } = await supabase.rpc(
        "salesdetail_product_options",
        { p_transno: transactionNumber },
      );
      if (optionsError || !Array.isArray(options) || !options.every(isProductOption)) {
        console.error("Sales Detail product options query failed.", {
          code: optionsError?.code,
          validData: Array.isArray(options),
        });
        return errorResponse("Could not load available products. Please try again.", 502);
      }
      for (const option of options) {
        const unitPrice = parseDecimal(option.unitprice);
        if (option.unitprice !== null && unitPrice === null) {
          console.error("Sales Detail product options returned an invalid price.");
          return errorResponse("Could not load available products. Please try again.", 502);
        }
        products.push({
          prodCode: option.prodcode,
          description: option.description ?? "",
          unit: option.unit,
          unitPrice,
        });
      }
    }

    const details = visibleDetails.map((row) => {
      const quantity = parseDecimal(row.quantity);
      const unitPrice = parseDecimal(row.unitprice);
      const lineTotal = parseDecimal(row.line_total);
      if (
        quantity === null ||
        (row.unitprice !== null && unitPrice === null) ||
        (row.line_total !== null && lineTotal === null)
      ) {
        return null;
      }
      const detail: Record<string, unknown> = {
        prodCode: row.prodcode,
        productDescription: row.product_description ?? "",
        quantity,
        unitPrice,
        lineTotal,
      };
      if (isAdmin) {
        detail.is_deleted = row.is_deleted;
        detail.stamp = row.stamp;
      }
      return detail;
    });
    if (details.some((detail) => detail === null)) {
      console.error("Sales Detail list RPC returned invalid line values.");
      return errorResponse("Could not load Sales Details. Please try again.", 502);
    }

    return Response.json(
      {
        sale: {
          transNo: first.transno,
          salesDate: first.salesdate ?? "",
          customerName: first.custname,
          employeeName: first.employeename,
        },
        details,
        total: totalUnavailable ? null : total,
        totalUnavailable,
        status: requestedStatus,
        statusCounts: isAdmin
          ? {
            all: allDetails.length,
            active: allDetails.filter((row) => row.is_deleted === false).length,
            inactive: allDetails.filter((row) => row.is_deleted === true).length,
          }
          : null,
        permissions,
        products,
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error(
      "Sales Detail list service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Sales Details are temporarily unavailable.", 503);
  }
}

export async function POST(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Sales Detail request origin is not allowed.", 403);
  }
  const authorization = await authorizeRight("sales.sale_detail_add");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }
  const transactionNumber = await getTransactionNumber(context);
  if (!transactionNumber) return errorResponse("Invalid transaction number.", 400);

  const body = await readJsonRequestBody(request);
  if (
    !isRecord(body) ||
    !hasExpectedFields(body, ["prodCode", "quantity"])
  ) {
    return errorResponse("Enter a Product and Quantity only.", 400);
  }
  const productCode = parseProductCode(body.prodCode);
  const quantity = parseQuantity(body.quantity);
  if (!productCode) return errorResponse("Select a valid product.", 400);
  if (quantity === null) {
    return errorResponse("Quantity must be between 0 and 99999999.99 with at most two decimal places.", 400);
  }
  return mutateDetail("add", transactionNumber, productCode, quantity, authorization);
}

export async function PATCH(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Sales Detail request origin is not allowed.", 403);
  }
  const body = await readJsonRequestBody(request);
  if (!isRecord(body) || typeof body.action !== "string") {
    return errorResponse("Invalid Sales Detail action.", 400);
  }
  const action = body.action;
  if (action !== "edit" && action !== "delete" && action !== "restore") {
    return errorResponse("Unsupported Sales Detail action.", 400);
  }
  if (action === "restore") {
    if (!hasExpectedFields(body, ["action", "prodCode"])) {
      return errorResponse("Enter a Product only.", 400);
    }
    const productCode = parseProductCode(body.prodCode);
    if (!productCode) return errorResponse("Select a valid product.", 400);

    const authorization = await authorizeModule("SALES");
    if (!authorization.allowed) {
      return errorResponse(authorization.error, authorization.status);
    }
    if (authorization.actor.role === "user") {
      return errorResponse("Only Admins and Superadmins can restore detail lines.", 403);
    }

    const transactionNumber = await getTransactionNumber(context);
    if (!transactionNumber) return errorResponse("Invalid transaction number.", 400);
    return mutateDetail(
      "restore",
      transactionNumber,
      productCode,
      null,
      authorization,
    );
  }

  const permission = action === "edit"
    ? "sales.sale_detail_edit"
    : "sales.sale_detail_delete";
  const authorization = await authorizeRight(permission);
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }
  const transactionNumber = await getTransactionNumber(context);
  if (!transactionNumber) return errorResponse("Invalid transaction number.", 400);

  if (action === "edit") {
    if (!hasExpectedFields(body, ["action", "prodCode", "quantity"])) {
      return errorResponse("Enter a Product and Quantity only.", 400);
    }
    const productCode = parseProductCode(body.prodCode);
    const quantity = parseQuantity(body.quantity);
    if (!productCode) return errorResponse("Select a valid product.", 400);
    if (quantity === null) {
      return errorResponse("Quantity must be between 0 and 99999999.99 with at most two decimal places.", 400);
    }
    return mutateDetail("edit", transactionNumber, productCode, quantity, authorization);
  }

  if (!hasExpectedFields(body, ["action", "prodCode"])) {
    return errorResponse("Enter a Product only.", 400);
  }
  const productCode = parseProductCode(body.prodCode);
  if (!productCode) return errorResponse("Select a valid product.", 400);
  return mutateDetail(action, transactionNumber, productCode, null, authorization);
}
