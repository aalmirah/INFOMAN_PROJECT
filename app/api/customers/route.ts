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

const CUSTOMER_ADMIN_COLUMNS =
  "custno, custname, address, payterm, is_deleted, stamp";
const CUSTOMER_USER_COLUMNS = "custno, custname, address, payterm";
const PAYMENT_TERMS = ["COD", "30D", "45D"] as const;
const CUSTOMER_STATUSES = ["all", "active", "inactive"] as const;
const NO_STORE = { "Cache-Control": "no-store" };

type PaymentTerm = (typeof PAYMENT_TERMS)[number];
type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];
type CustomerInput = {
  custno: string;
  custname: string;
  address: string;
  payterm: PaymentTerm;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPaymentTerm(value: unknown): value is PaymentTerm {
  return typeof value === "string" &&
    PAYMENT_TERMS.some((term) => term === value);
}

function isCustomerStatus(value: string): value is CustomerStatus {
  return CUSTOMER_STATUSES.some((status) => status === value);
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

function getCustomerActorName(value: string): string | null {
  const name = value.trim();
  return name && name.toLowerCase() !== "authenticator" ? name : null;
}

function customerMutationRpcArgs(
  action: "add" | "edit" | "delete" | "restore",
  custno: string,
  actorName: string,
  customer: CustomerInput | null = null,
) {
  return {
    p_action: action,
    p_custno: custno,
    p_actor_name: actorName,
    p_custname: customer?.custname ?? null,
    p_address: customer?.address ?? null,
    p_payterm: customer?.payterm ?? null,
  };
}

function parseCustomerInput(value: Record<string, unknown>): CustomerInput | null {
  if (
    typeof value.custno !== "string" ||
    typeof value.custname !== "string" ||
    typeof value.address !== "string" ||
    typeof value.payterm !== "string"
  ) {
    return null;
  }

  const custno = value.custno.trim();
  const custname = value.custname.trim();
  const address = value.address.trim();
  const payterm = value.payterm.trim();
  if (
    !custno ||
    custno.length > 5 ||
    !custname ||
    !address ||
    address.length > 50 ||
    !isPaymentTerm(payterm)
  ) {
    return null;
  }

  return { custno, custname, address, payterm };
}

export async function GET(request: Request): Promise<Response> {
  const authorization = await authorizeModule("CUSTOMER");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }

  const url = new URL(request.url);
  const search = sanitizeSearch(url.searchParams.get("search") ?? "");
  const requestedPaymentTerm = url.searchParams.get("payterm") ?? "all";
  const defaultStatus = authorization.actor.role === "user" ? "active" : "all";
  const requestedStatus = url.searchParams.get("status") ?? defaultStatus;

  if (
    (requestedPaymentTerm !== "all" && !isPaymentTerm(requestedPaymentTerm)) ||
    !isCustomerStatus(requestedStatus)
  ) {
    return errorResponse("Invalid customer list filters.", 400);
  }
  if (authorization.actor.role === "user" && requestedStatus !== "active") {
    return errorResponse("Only active customers are available to your account.", 403);
  }

  try {
    const supabase = getSupabaseAdminClient();
    let query = supabase
      .from("customer")
      .select(
        authorization.actor.role === "user"
          ? CUSTOMER_USER_COLUMNS
          : CUSTOMER_ADMIN_COLUMNS,
      );

    if (requestedStatus === "active") {
      query = query.eq("is_deleted", false);
    } else if (requestedStatus === "inactive") {
      query = query.eq("is_deleted", true);
    }

    if (search) {
      query = query.or(
        `custno.ilike.*${search}*,custname.ilike.*${search}*,address.ilike.*${search}*`,
      );
    }

    if (requestedPaymentTerm !== "all") {
      query = query.eq("payterm", requestedPaymentTerm);
    }

    const { data, error } = await query.order("custno", { ascending: true });

    if (error || !Array.isArray(data)) {
      console.error("Customer list query failed.", {
        code: error?.code,
        validData: Array.isArray(data),
      });
      return errorResponse("Could not load customers. Please try again.", 502);
    }

    let statusCounts: { all: number; active: number; inactive: number } | null = null;
    if (authorization.actor.role !== "user") {
      const countQuery = () => supabase
        .from("customer")
        .select("custno", { count: "exact", head: true });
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
        console.error("Customer status counts query failed.", {
          all: allCount.error?.code,
          active: activeCount.error?.code,
          inactive: inactiveCount.error?.code,
        });
        return errorResponse("Could not load customer status counts.", 502);
      }

      statusCounts = {
        all: allCount.count,
        active: activeCount.count,
        inactive: inactiveCount.count,
      };
    }

    return Response.json(
      {
        customers: data,
        status: requestedStatus,
        statusCounts,
        permissions: {
          canAdd: hasGrantedRight(authorization.rights, "customers.add"),
          canEdit: hasGrantedRight(authorization.rights, "customers.edit"),
          canDelete: hasGrantedRight(authorization.rights, "customers.delete"),
          showAdminColumns: authorization.actor.role !== "user",
        },
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error(
      "Customer list service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Customer list is temporarily unavailable.", 503);
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Customer creation request origin is not allowed.", 403);
  }

  const authorization = await authorizeRight("customers.add");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }
  const actorName = getCustomerActorName(authorization.actor.name);
  if (!actorName) {
    return errorResponse("Could not verify the authenticated customer identity.", 503);
  }

  const body = await readJsonRequestBody(request);
  if (
    !isRecord(body) ||
    Object.keys(body).length !== 4 ||
    !["custno", "custname", "address", "payterm"].every((key) =>
      Object.hasOwn(body, key),
    )
  ) {
    return errorResponse("Invalid customer fields.", 400);
  }
  const customer = parseCustomerInput(body);
  if (!customer) {
    return errorResponse(
      "Enter a customer number (up to 5 characters), a customer name, and address (up to 50). Payment Terms must be COD, 30D, or 45D.",
      400,
    );
  }

  try {
    const { data, error } = await getSupabaseAdminClient().rpc(
      "mutate_customer_with_actor",
      customerMutationRpcArgs("add", customer.custno, actorName, customer),
    );

    if (error) {
      console.error("Customer creation failed.", {
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
      });
      return errorResponse(
        error.code === "23505"
          ? "A customer with that number already exists."
          : "Could not add customer. Please try again.",
        error.code === "23505" ? 409 : 502,
      );
    }
    if (data !== true) {
      console.error("Customer creation RPC returned an invalid result.");
      return errorResponse("Could not add customer. Please try again.", 502);
    }

    return Response.json({ success: true }, { status: 201, headers: NO_STORE });
  } catch (error) {
    console.error(
      "Customer creation service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Could not add customer. Please try again.", 503);
  }
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Customer update request origin is not allowed.", 403);
  }

  const body = await readJsonRequestBody(request);
  if (!isRecord(body) || typeof body.action !== "string") {
    return errorResponse("Invalid customer action.", 400);
  }

  const action = body.action;
  if (action !== "edit" && action !== "delete" && action !== "restore") {
    return errorResponse("Unsupported customer action.", 400);
  }
  const rightCode = action === "edit" ? "customers.edit" : "customers.delete";
  const authorization = await authorizeRight(rightCode);
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }
  const actorName = getCustomerActorName(authorization.actor.name);
  if (!actorName) {
    return errorResponse("Could not verify the authenticated customer identity.", 503);
  }
  if (action === "restore" && authorization.actor.role === "user") {
    return errorResponse("Only Admins can restore customers.", 403);
  }

  if (
    typeof body.custno !== "string" ||
    !body.custno.trim() ||
    body.custno.trim().length > 5
  ) {
    return errorResponse("Invalid customer number.", 400);
  }
  const custno = body.custno.trim();

  let customerToEdit: CustomerInput | null = null;
  if (action === "edit") {
    if (
      Object.keys(body).length !== 5 ||
      !["action", "custno", "custname", "address", "payterm"].every((key) =>
        Object.hasOwn(body, key),
      )
    ) {
      return errorResponse("Invalid customer fields.", 400);
    }
    const customer = parseCustomerInput(body);
    if (!customer) {
      return errorResponse(
        "Enter a customer name and address (up to 50). Payment Terms must be COD, 30D, or 45D.",
        400,
      );
    }
    customerToEdit = customer;
  } else if (Object.keys(body).length !== 2) {
    return errorResponse("Invalid customer action fields.", 400);
  }

  try {
    const { data, error } = await getSupabaseAdminClient().rpc(
      "mutate_customer_with_actor",
      customerMutationRpcArgs(action, custno, actorName, customerToEdit),
    );

    if (error) {
      console.error(`Customer ${action} failed.`, {
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
      });
      return errorResponse(`Could not ${action} customer. Please try again.`, 502);
    }
    if (data === false) {
      return errorResponse("Customer not found or no longer in that state.", 404);
    }
    if (data !== true) {
      console.error(`Customer ${action} RPC returned an invalid result.`);
      return errorResponse(`Could not ${action} customer. Please try again.`, 502);
    }

    return Response.json({ success: true }, { headers: NO_STORE });
  } catch (error) {
    console.error(
      `Customer ${action} service is unavailable.`,
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse(`Could not ${action} customer. Please try again.`, 503);
  }
}
