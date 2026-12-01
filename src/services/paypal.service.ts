import { paypalFetch, isPaypalConfigured } from "@/lib/paypal/client";
import { CurrencyCode } from "@/types";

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
  payeeMerchantId?: string;
  error?: string;
  raw?: any;
}

const ZERO_DECIMAL_CURRENCIES = new Set(["JPY"]);

/**
 * Formats monetary amounts according to PayPal REST API v2 currency rules.
 * PayPal rejects decimal places for zero-decimal currencies such as JPY.
 */
export function formatPaypalCurrencyAmount(amount: number, currency: string): string {
  const upper = currency.toUpperCase();
  if (ZERO_DECIMAL_CURRENCIES.has(upper)) {
    return Math.round(amount).toString();
  }
  return amount.toFixed(2);
}

/**
 * Creates a server-authoritative order in PayPal REST API v2.
 */
export async function createPaypalOrder(input: CreatePaypalOrderInput): Promise<PaypalOrderResult> {
  if (!isPaypalConfigured) {
    throw new Error("PayPal is not configured. Missing PAYPAL_CLIENT_ID or PAYPAL_CLIENT_SECRET.");
  }

  const { orderId, orderNumber, amount, currency, origin, items } = input;
  const currencyUpper = currency.toUpperCase();
  const appUrl = origin || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

  // Compute line items with PayPal currency precision rules
  let itemSum = 0;
  const paypalItems = items.map((i) => {
    const unitPriceStr = formatPaypalCurrencyAmount(i.unitPrice, currencyUpper);
    itemSum += Number(unitPriceStr) * i.quantity;
    return {
      name: (i.productTitle || "3D Digital STL Model").slice(0, 127),
      unit_amount: {
        currency_code: currencyUpper,
        value: unitPriceStr,
      },
      quantity: i.quantity.toString(),
      category: "DIGITAL_GOODS",
    };
  });

  const formattedOrderTotal = formatPaypalCurrencyAmount(amount, currencyUpper);
  const formattedItemTotal = formatPaypalCurrencyAmount(itemSum, currencyUpper);

  // PayPal requires amount.value === breakdown.item_total.value exactly
  const amountBlock: any = {
    currency_code: currencyUpper,
    value: formattedOrderTotal,
  };
  if (formattedOrderTotal === formattedItemTotal) {
    amountBlock.breakdown = {
      item_total: {
        currency_code: currencyUpper,
        value: formattedItemTotal,
      },
    };
  }

  const payload: any = {
    intent: "CAPTURE",
    purchase_units: [
      {
        reference_id: orderId,
        custom_id: orderNumber,
        description: `Order #${orderNumber} – The Print Factory 3D Models`,
        amount: amountBlock,
        items: formattedOrderTotal === formattedItemTotal ? paypalItems : undefined,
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

  // Deterministic idempotency key per order/attempt protects against network retries
  const idempotencyKey = `create_${orderNumber}_${Date.now()}`;
  const response = await paypalFetch<any>("/v2/checkout/orders", {
    method: "POST",
    headers: {
      "PayPal-Request-Id": idempotencyKey,
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok || !response.data?.id) {
    const errorDetails =
      response.data?.details?.[0]?.description ||
      response.data?.message ||
      JSON.stringify(response.data);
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
 * Retrieves order status from PayPal REST API v2.
 */
export async function getPaypalOrder(paypalOrderId: string): Promise<any> {
  const response = await paypalFetch<any>(
    `/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}`,
    { method: "GET" }
  );

  if (!response.ok) {
    throw new Error(`Failed to retrieve PayPal order: ${response.status}`);
  }

  return response.data;
}

/**
 * Validates captured PayPal order payload against internal database expectations:
 * capture status, currency, amount, order references (reference_id / custom_id), and payee.
 */
function validateCapturedOrderData(
  orderData: any,
  paypalOrderId: string,
  expectedOrder: {
    id: string;
    orderNumber: string;
    total: number;
    currency: string;
  }
): PaypalCaptureResult {
  if (orderData?.id && orderData.id !== paypalOrderId) {
    return {
      success: false,
      paypalOrderId,
      status: orderData.status || "MISMATCH",
      error: `PayPal order ID mismatch: received ${orderData.id}, expected ${paypalOrderId}.`,
      raw: orderData,
    };
  }

  const purchaseUnit = orderData?.purchase_units?.[0];
  const capture = purchaseUnit?.payments?.captures?.[0];

  if (!purchaseUnit || !capture) {
    return {
      success: false,
      paypalOrderId,
      status: orderData?.status || "UNKNOWN",
      error: "No capture entity returned by PayPal.",
      raw: orderData,
    };
  }

  const captureStatus = capture.status; // "COMPLETED", "PENDING", "DECLINED", "FAILED"
  const capturedAmount = parseFloat(capture.amount?.value || "0");
  const capturedCurrency = (capture.amount?.currency_code || "").toUpperCase();
  const captureId = capture.id;
  const payeeMerchantId = purchaseUnit.payee?.merchant_id;

  // 1. Verify capture status
  if (captureStatus !== "COMPLETED") {
    return {
      success: false,
      captureId,
      paypalOrderId,
      status: captureStatus,
      amount: capture.amount?.value,
      currency: capturedCurrency,
      payeeMerchantId,
      error: `PayPal capture status is ${captureStatus}. Expected COMPLETED.`,
      raw: orderData,
    };
  }

  // 2. Verify purchase unit order references (anti-substitution check)
  if (purchaseUnit.reference_id && purchaseUnit.reference_id !== expectedOrder.id) {
    return {
      success: false,
      captureId,
      paypalOrderId,
      status: captureStatus,
      payeeMerchantId,
      error: `Order reference mismatch: PayPal returned ${purchaseUnit.reference_id}, expected ${expectedOrder.id}.`,
      raw: orderData,
    };
  }

  if (purchaseUnit.custom_id && purchaseUnit.custom_id !== expectedOrder.orderNumber) {
    return {
      success: false,
      captureId,
      paypalOrderId,
      status: captureStatus,
      payeeMerchantId,
      error: `Order number mismatch: PayPal returned ${purchaseUnit.custom_id}, expected ${expectedOrder.orderNumber}.`,
      raw: orderData,
    };
  }

  // 3. Verify merchant/payee identity
  const configuredMerchantId = (process.env.PAYPAL_MERCHANT_ID || "").trim();
  if (!purchaseUnit.payee || (!purchaseUnit.payee.merchant_id && !purchaseUnit.payee.email_address)) {
    return {
      success: false,
      captureId,
      paypalOrderId,
      status: captureStatus,
      error: "PayPal response missing merchant/payee verification details.",
      raw: orderData,
    };
  }
  if (configuredMerchantId && payeeMerchantId && payeeMerchantId !== configuredMerchantId) {
    return {
      success: false,
      captureId,
      paypalOrderId,
      status: captureStatus,
      payeeMerchantId,
      error: `Merchant mismatch: captured payee ${payeeMerchantId} does not match store merchant.`,
      raw: orderData,
    };
  }

  // 4. Verify currency match
  const expectedCurrency = expectedOrder.currency.toUpperCase();
  if (capturedCurrency !== expectedCurrency) {
    return {
      success: false,
      captureId,
      paypalOrderId,
      status: captureStatus,
      payeeMerchantId,
      error: `Currency mismatch: Captured ${capturedCurrency}, expected ${expectedCurrency}.`,
      raw: orderData,
    };
  }

  // 5. Verify amount match within tolerance
  const expectedAmount = Number(formatPaypalCurrencyAmount(expectedOrder.total, expectedCurrency));
  const tolerance = ZERO_DECIMAL_CURRENCIES.has(expectedCurrency) ? 0.5 : 0.05;
  const diff = Math.abs(capturedAmount - expectedAmount);
  if (diff > tolerance) {
    return {
      success: false,
      captureId,
      paypalOrderId,
      status: captureStatus,
      payeeMerchantId,
      error: `Amount mismatch: Captured ${capturedAmount}, expected ${expectedAmount}.`,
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
    payeeMerchantId,
    raw: orderData,
  };
}

/**
 * Executes server-side capture for an approved PayPal order.
 * Strictly verifies capture status, amount, currency, merchant/payee, and order references.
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

  const idempotencyKey = `capture_${expectedOrder.orderNumber}_${paypalOrderId}`;

  const response = await paypalFetch<any>(
    `/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}/capture`,
    {
      method: "POST",
      headers: {
        "PayPal-Request-Id": idempotencyKey,
      },
      body: JSON.stringify({}),
    }
  );

  // If PayPal reports the order was already captured, fetch the order and validate its completed capture
  if (!response.ok) {
    const issue = response.data?.details?.[0]?.issue;
    if (issue === "ORDER_ALREADY_CAPTURED") {
      try {
        const existingOrderData = await getPaypalOrder(paypalOrderId);
        return validateCapturedOrderData(existingOrderData, paypalOrderId, expectedOrder);
      } catch (lookupErr: any) {
        console.error("Failed to fetch already-captured PayPal order:", lookupErr);
      }
    }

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

  return validateCapturedOrderData(response.data, paypalOrderId, expectedOrder);
}
