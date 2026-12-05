import { timingSafeEqual } from "node:crypto";
import { dispatchAccountEmailOutbox } from "@/lib/email/account-email-dispatcher";

export const runtime = "nodejs";

function json(body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function hasValidAuthorization(request: Request, secret: string): boolean {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return false;

  const supplied = Buffer.from(authorization.slice("Bearer ".length));
  const expected = Buffer.from(secret);
  return supplied.length === expected.length &&
    timingSafeEqual(supplied, expected);
}

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.ACCOUNT_EMAIL_DISPATCH_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) {
    return json({ error: "Email dispatcher is not configured." }, 503);
  }
  if (!hasValidAuthorization(request, secret)) {
    return json({ error: "Unauthorized." }, 401);
  }

  try {
    const summary = await dispatchAccountEmailOutbox();
    return json({ success: true, ...summary });
  } catch {
    console.error("Account email dispatcher could not complete.");
    return json(
      { error: "Email dispatch is temporarily unavailable." },
      503,
    );
  }
}
