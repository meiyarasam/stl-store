/**
 * Standalone PayPal REST API Client
 * Supports Sandbox and Live environments with server-side OAuth2 caching.
 */

const paypalClientId = process.env.PAYPAL_CLIENT_ID || "";
const paypalClientSecret = process.env.PAYPAL_CLIENT_SECRET || "";
const paypalEnvironment = (process.env.PAYPAL_ENVIRONMENT || "sandbox").toLowerCase();

export const isPaypalConfigured = Boolean(
  paypalClientId &&
  paypalClientSecret &&
  !paypalClientId.includes("placeholder") &&
  !paypalClientSecret.includes("placeholder")
);

export function getPaypalApiBase(): string {
  if (paypalEnvironment === "live" || paypalEnvironment === "production") {
    return "https://api-m.paypal.com";
  }
  return "https://api-m.sandbox.paypal.com";
}

// In-memory token cache to minimize OAuth2 roundtrips
let cachedAccessToken: string | null = null;
let tokenExpiresAt = 0;

/**
 * Retrieves a valid OAuth2 access token from PayPal REST API.
 * Uses cached token until 60 seconds before expiration.
 */
export async function getPaypalAccessToken(): Promise<string> {
  if (!isPaypalConfigured) {
    throw new Error("PayPal credentials (PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET) are not configured.");
  }

  // Return cached token if still valid
  const now = Date.now();
  if (cachedAccessToken && now < tokenExpiresAt - 60000) {
    return cachedAccessToken;
  }

  const auth = Buffer.from(`${paypalClientId}:${paypalClientSecret}`).toString("base64");
  const endpoint = `${getPaypalApiBase()}/v1/oauth2/token`;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
    cache: "no-store",
  });

  if (!response.ok) {
    const errorText = await response.text();
    console.error("PayPal OAuth2 token generation failed:", errorText);
    throw new Error(`Failed to authenticate with PayPal: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();
  cachedAccessToken = data.access_token;
  // data.expires_in is in seconds
  tokenExpiresAt = now + (data.expires_in || 3600) * 1000;

  return cachedAccessToken!;
}

/**
 * Standardized authenticated fetch wrapper for PayPal v2 REST APIs
 */
export async function paypalFetch<T = any>(
  path: string,
  options: RequestInit = {}
): Promise<{ ok: boolean; status: number; data: T }> {
  const token = await getPaypalAccessToken();
  const baseUrl = getPaypalApiBase();
  const url = path.startsWith("http") ? path : `${baseUrl}${path.startsWith("/") ? path : `/${path}`}`;

  const headers = new Headers(options.headers || {});
  headers.set("Authorization", `Bearer ${token}`);
  headers.set("Content-Type", "application/json");

  const response = await fetch(url, {
    ...options,
    headers,
    cache: "no-store",
  });

  let data: any = null;
  const contentType = response.headers.get("content-type");
  if (contentType && contentType.includes("application/json")) {
    data = await response.json();
  } else {
    data = await response.text();
  }

  return {
    ok: response.ok,
    status: response.status,
    data,
  };
}
