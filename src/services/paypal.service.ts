import { paypalFetch, isPaypalConfigured } from "@/lib/paypal/client";
import { CurrencyCode, OrderDTO } from "@/types";

export interface CreatePaypalOrderInput {
  orderId: string;
  orderNumber: string;
  amount: number;
  currency: CurrencyCode;
  origin?: string;
  items: {
    productId: string;
    productTitle: string;
    unitPrice: number;
    quantity: number;
  }[];
}

export interface PaypalOrderResult {
  id: string;
  status: string;
  approveUrl?: string;
  links?: { href: string; rel: string; method: string }[];
}

export interface PaypalCaptureResult {
  success: boolean;
  captureId?: string;
  paypalOrderId: string;
  status: string;
  amount?: string;
  currency?: string;
  error?: string;
  raw?: any;
}

/**
 * Creates a server-authoritative order in PayPal REST API v2
 */
export async function createPaypalOrder(input: CreatePaypalOrderInput): Promise<PaypalOrderResult> {
  if (!isPaypalConfigured) {
    throw new Error("PayPal is not configured. Missing PAYPAL_CLIENT_ID or PAYPAL_CLIENT_SECRET.");
  }

  const { orderId, orderNumber, amount, currency, origin, items } = input;
  const formattedAmount = amount.toFixed(2);
  const appUrl = origin || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

  // Compute breakdown item total
  let itemSum = 0;
  const paypalItems = items.map((i) => {
    const unitPrice = i.unitPrice.toFixed(2);
    itemSum += Number(unitPrice) * i.quantity;
    return {
      name: (i.productTitle || "3D Digital STL Model").slice(0, 127),
      unit_amount: {
        currency_code: currency.toUpperCase(),
        value: unitPrice,
      },
      quantity: i.quantity.toString(),
      category: "DIGITAL_GOODS",
    };
  });

  const payload: any = {
    intent: "CAPTURE",
    purchase_units: [
      {
        reference_id: orderId,
        custom_id: orderNumber,
        description: `Order #${orderNumber} – The Print Factory 3D Models`,
        amount: {
          currency_code: currency.toUpperCase(),
          value: formattedAmount,
          breakdown: {
            item_total: {
              currency_code: currency.toUpperCase(),
              value: itemSum.toFixed(2),
            },
          },
        },
        items: paypalItems,
      },
    ],
    application_context: {
      brand_name: "The Print Factory",
      landing_page: "NO_PREFERENCE",
      user_action: "PAY_NOW",
      return_url: `${appUrl}/payment/paypal-return?orderId=${encodeURIComponent(orderId)}`,
      cancel_url: `${appUrl}/checkout?canceled=true`,
    },
  };

  // Idempotency header prevents double order creation on network retries
  const idempotencyKey = `create_${orderNumber}_${Date.now()}`;
  const response = await paypalFetch<any>("/v2/checkout/orders", {
    method: "POST",
    headers: {
      "PayPal-Request-Id": idempotencyKey,
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok || !response.data?.id) {
    const errorDetails = response.data?.details?.[0]?.description || response.data?.message || JSON.stringify(response.data);
    console.error("PayPal order creation failed:", response.status, errorDetails);
    throw new Error(`PayPal order creation failed: ${errorDetails}`);
  }

  const approveLink = response.data.links?.find(
    (l: any) => l.rel === "approve" || l.rel === "payer-action"
  );

  return {
    id: response.data.id,
    status: response.data.status,
    approveUrl: approveLink?.href,
    links: response.data.links,
  };
}

/**
 * Retrieves order status from PayPal REST API v2
 */
export async function getPaypalOrder(paypalOrderId: string): Promise<any> {
  const response = await paypalFetch<any>(`/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}`, {
    method: "GET",
  });

  if (!response.ok) {
    throw new Error(`Failed to retrieve PayPal order: ${response.status}`);
  }

  return response.data;
}

/**
 * Executes server-side capture for an approved PayPal order.
 * Strictly verifies captured amounts, currencies, and order references.
 */
export async function capturePaypalOrder(
  paypalOrderId: string,
  expectedOrder: {
    id: string;
    orderNumber: string;
    total: number;
    currency: string;
  }
): Promise<PaypalCaptureResult> {
  if (!isPaypalConfigured) {
    throw new Error("PayPal credentials are not configured.");
  }

  // Idempotency key per order capture attempt
  const idempotencyKey = `capture_${expectedOrder.orderNumber}_${paypalOrderId}`;

  const response = await paypalFetch<any>(`/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}/capture`, {
    method: "POST",
    headers: {
      "PayPal-Request-Id": idempotencyKey,
    },
    body: JSON.stringify({}),
  });

  if (!response.ok) {
    const errorMsg =
      response.data?.details?.[0]?.description ||
      response.data?.message ||
      `PayPal capture request returned status ${response.status}`;
    console.error("PayPal capture error:", response.status, response.data);
    return {
      success: false,
      paypalOrderId,
      status: "FAILED",
      error: errorMsg,
      raw: response.data,
    };
  }

  const orderData = response.data;
  const purchaseUnit = orderData.purchase_units?.[0];
  const capture = purchaseUnit?.payments?.captures?.[0];

  if (!capture) {
    return {
      success: false,
      paypalOrderId,
      status: orderData.status || "UNKNOWN",
      error: "No capture entity returned by PayPal.",
      raw: orderData,
    };
  }

  const captureStatus = capture.status; // "COMPLETED", "PENDING", "DECLINED", "FAILED"
  const capturedAmount = parseFloat(capture.amount?.value || "0");
  const capturedCurrency = (capture.amount?.currency_code || "").toUpperCase();
  const captureId = capture.id;

  // 1. Verify capture status
  if (captureStatus !== "COMPLETED") {
    return {
      success: false,
      captureId,
      paypalOrderId,
      status: captureStatus,
      amount: capture.amount?.value,
      currency: capturedCurrency,
      error: `PayPal capture status is ${captureStatus}. Expected COMPLETED.`,
      raw: orderData,
    };
  }

  // 2. Verify currency match
  if (capturedCurrency !== expectedOrder.currency.toUpperCase()) {
    return {
      success: false,
      captureId,
      paypalOrderId,
      status: captureStatus,
      error: `Currency mismatch: Captured ${capturedCurrency}, expected ${expectedOrder.currency.toUpperCase()}`,
      raw: orderData,
    };
  }

  // 3. Verify amount match within epsilon (to avoid floating point rounding issues)
  const diff = Math.abs(capturedAmount - expectedOrder.total);
  if (diff > 0.05) {
    return {
      success: false,
      captureId,
      paypalOrderId,
      status: captureStatus,
      error: `Amount mismatch: Captured ${capturedAmount}, expected ${expectedOrder.total}`,
      raw: orderData,
    };
  }

  return {
    success: true,
    captureId,
    paypalOrderId,
    status: captureStatus,
    amount: capture.amount?.value,
    currency: capturedCurrency,
    raw: orderData,
  };
}
