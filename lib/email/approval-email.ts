import "server-only";

import nodemailer from "nodemailer";

type ApprovalEmailSettings = {
  host: string;
  port: number;
  user: string;
  password: string;
  fromAddress: string;
  fromName: string;
};

export class EmailDeliveryError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "EmailDeliveryError";
  }
}

function requiredSetting(name: string): string {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new EmailDeliveryError("Email configuration is incomplete.", false);
  }
  return value;
}

function headerSetting(name: string): string {
  const value = requiredSetting(name).trim();
  if (/[\r\n]/.test(value)) {
    throw new EmailDeliveryError("Email configuration is invalid.", false);
  }
  return value;
}

function getSettings(): ApprovalEmailSettings {
  const portValue = requiredSetting("APPROVAL_EMAIL_SMTP_PORT").trim();
  if (!/^\d+$/.test(portValue)) {
    throw new EmailDeliveryError("Email configuration is invalid.", false);
  }

  const port = Number(portValue);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new EmailDeliveryError("Email configuration is invalid.", false);
  }

  return {
    host: headerSetting("APPROVAL_EMAIL_SMTP_HOST"),
    port,
    user: headerSetting("APPROVAL_EMAIL_SMTP_USER"),
    password: requiredSetting("APPROVAL_EMAIL_SMTP_PASSWORD"),
    fromAddress: headerSetting("APPROVAL_EMAIL_FROM_ADDRESS"),
    fromName: headerSetting("APPROVAL_EMAIL_FROM_NAME"),
  };
}

function cleanName(value: string | null): string {
  return (value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

function validateRecipientEmail(email: string): string {
  const recipient = email.trim();
  if (
    !recipient ||
    /[\r\n]/.test(recipient) ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)
  ) {
    throw new EmailDeliveryError("The recipient address is invalid.", false);
  }
  return recipient;
}

function validateSetupUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new EmailDeliveryError("The password setup link is invalid.", false);
  }

  const localHost = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && localHost)) ||
    url.username ||
    url.password ||
    url.pathname !== "/auth/callback" ||
    !url.searchParams.get("token_hash") ||
    url.searchParams.get("type") !== "recovery" ||
    url.searchParams.get("next") !== "/reset-password/confirm"
  ) {
    throw new EmailDeliveryError("The password setup link is invalid.", false);
  }
  return url.toString();
}

function isRetryableSmtpError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return true;

  const responseCode = "responseCode" in error ? error.responseCode : undefined;
  if (typeof responseCode === "number") {
    if (responseCode >= 400 && responseCode < 500) return true;
    if (responseCode >= 500 && responseCode < 600) return false;
  }

  const code = "code" in error ? error.code : undefined;
  if (typeof code !== "string") return true;
  if (["EAUTH", "EENVELOPE", "EMESSAGE"].includes(code)) return false;
  return true;
}

async function sendEmail(
  recipient: string,
  subject: string,
  text: string,
  html: string,
): Promise<void> {
  const settings = getSettings();
  let transporter: ReturnType<typeof nodemailer.createTransport> | undefined;
  try {
    transporter = nodemailer.createTransport({
      host: settings.host,
      port: settings.port,
      secure: settings.port === 465,
      requireTLS: settings.port !== 465,
      auth: {
        user: settings.user,
        pass: settings.password,
      },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
    });

    const result = await transporter.sendMail({
      from: {
        name: settings.fromName,
        address: settings.fromAddress,
      },
      to: recipient,
      subject,
      text,
      html,
    });
    if (
      result.accepted.length === 0 ||
      result.rejected.length > 0
    ) {
      throw new EmailDeliveryError("SMTP did not accept the recipient.", false);
    }
  } catch (error) {
    if (error instanceof EmailDeliveryError) throw error;
    const retryable = isRetryableSmtpError(error);
    throw new EmailDeliveryError(
      retryable
        ? "SMTP delivery is temporarily unavailable."
        : "SMTP permanently rejected the message.",
      retryable,
    );
  } finally {
    transporter?.close();
  }
}

function emailLayout(title: string, greeting: string, content: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(title)}</title>
  </head>
  <body style="margin:0;background-color:#f4f6f8;color:#202936;font-family:Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;background-color:#f4f6f8;">
      <tr>
        <td align="center" style="padding:24px 12px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;max-width:600px;border-collapse:collapse;background-color:#ffffff;border:1px solid #e1e6eb;border-radius:8px;">
            <tr>
              <td style="padding:28px 24px 12px;font-size:14px;font-weight:700;color:#315b45;">HOPE Inc. ERP</td>
            </tr>
            <tr>
              <td style="padding:8px 24px 28px;font-size:16px;line-height:1.6;">
                <h1 style="margin:0 0 20px;font-size:24px;line-height:1.3;color:#202936;">${escapeHtml(title)}</h1>
                <p style="margin:0 0 16px;">${escapeHtml(greeting)}</p>
                ${content}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function greetingFor(firstName: string | null, lastName: string | null): string {
  const fullName = [cleanName(firstName), cleanName(lastName)]
    .filter(Boolean)
    .join(" ");
  return fullName ? `Hello, ${fullName},` : "Hello,";
}

export async function sendApprovalEmail(
  email: string,
  firstName: string | null,
  lastName: string | null,
  setupUrl: string,
): Promise<void> {
  const recipient = validateRecipientEmail(email);
  const safeSetupUrl = validateSetupUrl(setupUrl);
  const greeting = greetingFor(firstName, lastName);
  const text = [
    greeting,
    "",
    "Your HOPE Inc. ERP account has been approved.",
    "",
    "Complete your required password setup using this secure, time-limited link:",
    safeSetupUrl,
    "",
    "If you have questions, please contact your administrator.",
  ].join("\n");
  const html = emailLayout(
    "Account approved",
    greeting,
    `<p style="margin:0 0 16px;">Your HOPE Inc. ERP account has been approved.</p>
     <p style="margin:0 0 16px;">Complete your required password setup using this secure, time-limited link:</p>
     <p style="margin:0 0 20px;"><a href="${escapeHtml(safeSetupUrl)}" style="display:inline-block;padding:12px 18px;background-color:#315b45;border-radius:5px;color:#ffffff;text-decoration:none;font-weight:700;">Set up password</a></p>
     <p style="margin:0 0 16px;word-break:break-all;">If the button does not work, copy this link into your browser:<br>${escapeHtml(safeSetupUrl)}</p>
     <p style="margin:0;">If you have questions, please contact your administrator.</p>`,
  );
  await sendEmail(
    recipient,
    "Your HOPE Inc. ERP account has been approved",
    text,
    html,
  );
}

export async function sendRejectionEmail(
  email: string,
  firstName: string | null,
  lastName: string | null,
): Promise<void> {
  const recipient = validateRecipientEmail(email);
  const greeting = greetingFor(firstName, lastName);
  const text = [
    greeting,
    "",
    "We're sorry to inform you that your HOPE Inc. ERP account application was not approved.",
    "",
    "Please contact your administrator if you have questions.",
  ].join("\n");
  const html = emailLayout(
    "Account application update",
    greeting,
    `<p style="margin:0 0 16px;">We're sorry to inform you that your HOPE Inc. ERP account application was not approved.</p>
     <p style="margin:0;">Please contact your administrator if you have questions.</p>`,
  );
  await sendEmail(
    recipient,
    "An update about your HOPE Inc. ERP account",
    text,
    html,
  );
}
