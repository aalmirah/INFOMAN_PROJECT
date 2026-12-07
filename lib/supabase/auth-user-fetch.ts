function isAuthUserVerificationRequest(input: RequestInfo | URL, init?: RequestInit): boolean {
  const request = typeof input === "string" || input instanceof URL ? null : input;
  const url = typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url;
  const method = init?.method ?? request?.method ?? "GET";

  try {
    return method.toUpperCase() === "GET" &&
      new URL(url).pathname === "/auth/v1/user";
  } catch {
    return false;
  }
}

function isUndiciConnectTimeout(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("cause" in error)) {
    return false;
  }
  const cause = error.cause;
  return typeof cause === "object" && cause !== null &&
    "code" in cause && cause.code === "UND_ERR_CONNECT_TIMEOUT";
}

export function createAuthUserFetch(baseFetch: typeof fetch): typeof fetch {
  return async (input, init) => {
    if (!isAuthUserVerificationRequest(input, init)) {
      return baseFetch(input, init);
    }

    try {
      return await baseFetch(input, init);
    } catch (error) {
      if (!isUndiciConnectTimeout(error)) throw error;
      return baseFetch(input, init);
    }
  };
}

export const authUserFetch = createAuthUserFetch(fetch);
