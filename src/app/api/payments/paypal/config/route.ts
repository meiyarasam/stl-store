import { NextResponse } from "next/server";
import { isPaypalConfigured } from "@/lib/paypal/client";

export const dynamic = "force-dynamic";

/**
 * Exposes public non-secret PayPal frontend configuration so Vercel deployments
 * without NEXT_PUBLIC_PAYPAL_ENVIRONMENT automatically synchronize with server PAYPAL_ENVIRONMENT.
 * Never exposes PAYPAL_CLIENT_SECRET.
 */
export async function GET() {
  const rawEnv = (process.env.PAYPAL_ENVIRONMENT || process.env.NEXT_PUBLIC_PAYPAL_ENVIRONMENT || "sandbox")
    .toLowerCase()
    .trim();

  const environment: "production" | "sandbox" =
    rawEnv === "production" || rawEnv === "live" ? "production" : "sandbox";

  const clientId = (
    process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID ||
    process.env.PAYPAL_CLIENT_ID ||
    ""
  ).trim();

  return NextResponse.json(
    {
      configured: isPaypalConfigured && Boolean(clientId),
      environment,
      clientId,
    },
    {
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    }
  );
}
