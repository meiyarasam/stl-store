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
  links?: {
    href: string;
    rel: string;
    method: string;
  }[];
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

export function logPaypalEvent(
  level: "info" | "warn" | "error",
  payload: {
    operation: string;
    internalOrderId?: string;
    paypalOrderId?: string;
    captureId?: string;
    httpStatus?: number;
    errorName?: string;
    issue?: string;
    transition?: string;
    detail?: string;
  }
) {
  const entry = {
    gateway: "PAYPAL",
    timestamp: new Date().toISOString(),
    ...payload,
  };

  if (level === "error") {
    console.error("[PayPal]", JSON.stringify(entry));
  } else if (level === "warn") {
    console.warn("[PayPal]", JSON.stringify(entry));
  } else {
    console.info("[PayPal]", JSON.stringify(entry));
  }
}

export function extractPaypalApproveUrl(
  links?: {
    href: string;
    rel: string;
    method?: string;
  }[]
): string | undefined {
  return links?.find(
    (link) =>
      link.rel === "approve" ||
      link.rel === "payer-action"
  )?.href;
}

/**
 * Formats monetary amounts according to PayPal REST API v2 currency rules.
 */
export function formatPaypalCurrencyAmount(
  amount: number,
  currency: string
): string {
  const upper = currency.toUpperCase();

  if (ZERO_DECIMAL_CURRENCIES.has(upper)) {
    return Math.round(amount).toString();
  }

  return amount.toFixed(2);
}

/**
 * Creates a server-authoritative order in PayPal REST API v2.
 */
export async function createPaypalOrder(
  input: CreatePaypalOrderInput
): Promise<PaypalOrderResult> {
  if (!isPaypalConfigured) {
    throw new Error(
      "PayPal is not configured. Missing PAYPAL_CLIENT_ID or PAYPAL_CLIENT_SECRET."
    );
  }

  const {
    orderId,
    orderNumber,
    amount,
    currency,
    origin,
    items,
  } = input;

  const currencyUpper = currency.toUpperCase();

  // Correctly normalize the application URL.
  const appUrl = (
    origin ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "http://localhost:3000"
  ).replace(/\/+$/, "");

  // Correct PayPal return URL.
  const returnUrl = new URL(
    "/payment/paypal-return",
    appUrl
  );

  returnUrl.searchParams.set("orderId", orderId);

  // Correct PayPal cancel URL.
  const cancelUrl = new URL(
    "/checkout",
    appUrl
  );

  cancelUrl.searchParams.set("canceled", "true");

  let itemSum = 0;

  const paypalItems = items.map((item) => {
    const unitPriceStr = formatPaypalCurrencyAmount(
      item.unitPrice,
      currencyUpper
    );

    itemSum += Number(unitPriceStr) * item.quantity;

    return {
      name: (
        item.productTitle || "3D Digital STL Model"
      ).slice(0, 127),

      unit_amount: {
        currency_code: currencyUpper,
        value: unitPriceStr,
      },

      quantity: item.quantity.toString(),

      category: "DIGITAL_GOODS",
    };
  });

  const formattedOrderTotal =
    formatPaypalCurrencyAmount(
      amount,
      currencyUpper
    );

  const formattedItemTotal =
    formatPaypalCurrencyAmount(
      itemSum,
      currencyUpper
    );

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

        description: `Order #${orderNumber} - The Print Factory 3D Models`,

        amount: amountBlock,

        items:
          formattedOrderTotal === formattedItemTotal
            ? paypalItems
            : undefined,
      },
    ],

    application_context: {
      brand_name: "The Print Factory",

      landing_page: "NO_PREFERENCE",

      user_action: "PAY_NOW",

      return_url: returnUrl.toString(),

      cancel_url: cancelUrl.toString(),
    },
  };

  const idempotencyKey =
    `create_${orderNumber}_${Date.now()}`;

  const response = await paypalFetch<any>(
    "/v2/checkout/orders",
    {
      method: "POST",

      headers: {
        "PayPal-Request-Id": idempotencyKey,
      },

      body: JSON.stringify(payload),
    }
  );

  if (!response.ok || !response.data?.id) {
    const issue = response.data?.details?.[0]?.issue;

    const errorDetails =
      response.data?.details?.[0]?.description ||
      response.data?.message ||
      "PayPal order creation returned an invalid response.";

    logPaypalEvent("error", {
      operation: "create_order",
      internalOrderId: orderId,
      httpStatus: response.status,
      errorName: response.data?.name,
      issue,
      detail: errorDetails,
    });

    throw new Error(
      `PayPal order creation failed: ${errorDetails}`
    );
  }

  const approveUrl = extractPaypalApproveUrl(
    response.data.links
  );

  logPaypalEvent("info", {
    operation: "create_order",
    internalOrderId: orderId,
    paypalOrderId: response.data.id,
    httpStatus: response.status,
    transition: `PAYPAL:${response.data.status}`,
  });

  return {
    id: response.data.id,
    status: response.data.status,
    approveUrl,
    links: response.data.links,
  };
}

/**
 * Retrieves order status from PayPal REST API v2.
 */
export async function getPaypalOrder(
  paypalOrderId: string
): Promise<any> {
  const response = await paypalFetch<any>(
    `/v2/checkout/orders/${encodeURIComponent(
      paypalOrderId
    )}`,
    {
      method: "GET",
    }
  );

  if (!response.ok) {
    logPaypalEvent("error", {
      operation: "get_order",
      paypalOrderId,
      httpStatus: response.status,
      errorName: response.data?.name,
      issue: response.data?.details?.[0]?.issue,
    });

    throw new Error(
      `Failed to retrieve PayPal order: ${response.status}`
    );
  }

  return response.data;
}

/**
 * Validates a completed PayPal capture against the internal order.
 */
export function validateCapturedOrderData(
  orderData: any,
  paypalOrderId: string,
  expectedOrder: {
    id: string;
    orderNumber: string;
    total: number;
    currency: string;
  }
): PaypalCaptureResult {
  // 1. Verify PayPal order ID.

  if (orderData?.id !== paypalOrderId) {
    return {
      success: false,
      paypalOrderId,
      status: orderData?.status || "MISMATCH",
      error: "PayPal order ID mismatch.",
    };
  }

  const purchaseUnit = orderData?.purchase_units?.[0];

  const capture =
    purchaseUnit?.payments?.captures?.[0];

  if (!purchaseUnit || !capture || !capture.id) {
    return {
      success: false,
      paypalOrderId,
      status: orderData?.status || "UNKNOWN",
      error: "No valid capture entity returned by PayPal.",
    };
  }

  const captureStatus = capture.status;

  const capturedAmount = Number(
    capture.amount?.value || 0
  );

  const capturedCurrency = (
    capture.amount?.currency_code || ""
  ).toUpperCase();

  const captureId = capture.id;

  const payeeMerchantId = (
    purchaseUnit.payee?.merchant_id || ""
  ).trim();

  // 2. Verify capture status.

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
    };
  }

  // 3. Verify internal order reference.

  if (purchaseUnit.reference_id !== expectedOrder.id) {
    return {
      success: false,
      captureId,
      paypalOrderId,
      status: captureStatus,
      error: "PayPal internal order reference mismatch.",
    };
  }

  // 4. Verify internal order number when returned (PayPal /capture may omit custom_id).

  const purchaseUnitCustomId = String(
    purchaseUnit.custom_id ?? ""
  ).trim();

  const captureCustomId = String(
    capture.custom_id ?? ""
  ).trim();

  if (
    (purchaseUnitCustomId &&
      purchaseUnitCustomId !== expectedOrder.orderNumber) ||
    (captureCustomId &&
      captureCustomId !== expectedOrder.orderNumber)
  ) {
    return {
      success: false,
      captureId,
      paypalOrderId,
      status: captureStatus,
      error: "PayPal order number mismatch.",
    };
  }

  // 5. Verify merchant/payee identity.

  const rawConfiguredMerchantId = (
    process.env.PAYPAL_MERCHANT_ID || ""
  ).trim();

  const isPlaceholderMerchantId =
    !rawConfiguredMerchantId ||
    /^(your[_-]?|placeholder|replace[_-]?|example)/i.test(
      rawConfiguredMerchantId
    ) ||
    rawConfiguredMerchantId.toLowerCase().includes("placeholder");

  const configuredMerchantId = isPlaceholderMerchantId
    ? ""
    : rawConfiguredMerchantId;

  const returnedMerchantEmail = (
    purchaseUnit.payee?.email_address || ""
  ).trim();

  if (
    configuredMerchantId &&
    (!payeeMerchantId || payeeMerchantId !== configuredMerchantId)
  ) {
    return {
      success: false,
      captureId,
      paypalOrderId,
      status: captureStatus,
      payeeMerchantId,
      error:
        "PayPal merchant ID does not match the configured store merchant.",
    };
  }

  if (
    purchaseUnit.payee &&
    !payeeMerchantId &&
    !returnedMerchantEmail
  ) {
    return {
      success: false,
      captureId,
      paypalOrderId,
      status: captureStatus,
      error:
        "PayPal returned invalid merchant/payee information.",
    };
  }

  // 6. Verify currency.

  const expectedCurrency =
    expectedOrder.currency.toUpperCase();

  if (capturedCurrency !== expectedCurrency) {
    return {
      success: false,
      captureId,
      paypalOrderId,
      status: captureStatus,
      payeeMerchantId,
      error: `Currency mismatch: captured ${capturedCurrency}, expected ${expectedCurrency}.`,
    };
  }

  // 7. Verify amount.

  const expectedAmount = Number(
    formatPaypalCurrencyAmount(
      expectedOrder.total,
      expectedCurrency
    )
  );

  const tolerance = ZERO_DECIMAL_CURRENCIES.has(expectedCurrency)
    ? 0.5
    : 0.005;

  const difference = Math.abs(
    capturedAmount - expectedAmount
  );

  if (
    !Number.isFinite(capturedAmount) ||
    difference > tolerance
  ) {
    return {
      success: false,
      captureId,
      paypalOrderId,
      status: captureStatus,
      payeeMerchantId,
      error: `Amount mismatch: captured ${capturedAmount}, expected ${expectedAmount}.`,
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
  };
}

/**
 * Executes server-side capture for an approved PayPal order.
 * Checks whether the gateway order was already captured before issuing a capture request.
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
    throw new Error(
      "PayPal credentials are not configured."
    );
  }

  // Pre-check whether PayPal has already captured this order (idempotent reconciliation)
  try {
    const existingOrderData = await getPaypalOrder(paypalOrderId);
    const existingStatus = String(existingOrderData?.status || "").toUpperCase();
    const existingCapture =
      existingOrderData?.purchase_units?.[0]?.payments?.captures?.[0];

    if (
      existingStatus === "COMPLETED" &&
      existingCapture?.status === "COMPLETED"
    ) {
      const validatedExisting = validateCapturedOrderData(
        existingOrderData,
        paypalOrderId,
        expectedOrder
      );

      logPaypalEvent(
        validatedExisting.success ? "info" : "warn",
        {
          operation: "capture_precheck_existing",
          internalOrderId: expectedOrder.id,
          paypalOrderId,
          captureId: validatedExisting.captureId,
          transition: validatedExisting.success
            ? "RECONCILED_ALREADY_CAPTURED"
            : `VALIDATION_FAILED:${validatedExisting.status}`,
          detail: validatedExisting.error,
        }
      );

      return validatedExisting;
    }
  } catch (precheckErr: any) {
    logPaypalEvent("warn", {
      operation: "capture_precheck",
      internalOrderId: expectedOrder.id,
      paypalOrderId,
      detail: precheckErr?.message,
    });
  }

  const idempotencyKey =
    `capture_${expectedOrder.orderNumber}_${paypalOrderId}`;

  const response = await paypalFetch<any>(
    `/v2/checkout/orders/${encodeURIComponent(
      paypalOrderId
    )}/capture`,
    {
      method: "POST",

      headers: {
        "PayPal-Request-Id": idempotencyKey,
      },

      body: JSON.stringify({}),
    }
  );

  // Handle an order that PayPal has already captured.

  if (!response.ok) {
    const issue = response.data?.details?.[0]?.issue;

    if (issue === "ORDER_ALREADY_CAPTURED") {
      logPaypalEvent("info", {
        operation: "capture_order",
        internalOrderId: expectedOrder.id,
        paypalOrderId,
        httpStatus: response.status,
        issue,
        transition: "FETCH_EXISTING_CAPTURED_ORDER",
      });

      try {
        const existingOrderData =
          await getPaypalOrder(paypalOrderId);

        const validated = validateCapturedOrderData(
          existingOrderData,
          paypalOrderId,
          expectedOrder
        );

        logPaypalEvent(
          validated.success ? "info" : "warn",
          {
            operation: "capture_existing_order",
            internalOrderId: expectedOrder.id,
            paypalOrderId,
            captureId: validated.captureId,
            transition: validated.success
              ? "CAPTURE_COMPLETED"
              : "VALIDATION_FAILED",
            detail: validated.error,
          }
        );

        return validated;
      } catch (lookupError: any) {
        logPaypalEvent("error", {
          operation: "capture_lookup_existing",
          internalOrderId: expectedOrder.id,
          paypalOrderId,
          detail: lookupError?.message,
        });
      }
    }

    const errorMessage =
      response.data?.details?.[0]?.description ||
      response.data?.message ||
      `PayPal capture request returned status ${response.status}`;

    logPaypalEvent("error", {
      operation: "capture_order",
      internalOrderId: expectedOrder.id,
      paypalOrderId,
      httpStatus: response.status,
      errorName: response.data?.name,
      issue,
      detail: errorMessage,
      transition: "CAPTURE_FAILED",
    });

    return {
      success: false,
      paypalOrderId,
      status: "FAILED",
      error: errorMessage,
    };
  }

  // Validate successful PayPal API response (enrich payee from GET order if omitted in /capture).
  let capturePayload = response.data;
  const rawMerchantId = (process.env.PAYPAL_MERCHANT_ID || "").trim();
  const hasRealMerchantId =
    Boolean(rawMerchantId) &&
    !/^(your[_-]?|placeholder|replace[_-]?|example)/i.test(rawMerchantId) &&
    !rawMerchantId.toLowerCase().includes("placeholder");

  if (
    hasRealMerchantId &&
    !capturePayload?.purchase_units?.[0]?.payee?.merchant_id
  ) {
    try {
      const fullOrderData = await getPaypalOrder(paypalOrderId);
      if (fullOrderData?.id === paypalOrderId) {
        capturePayload = fullOrderData;
      }
    } catch {
      // Fall back to capturePayload validation
    }
  }

  const validated = validateCapturedOrderData(
    capturePayload,
    paypalOrderId,
    expectedOrder
  );

  logPaypalEvent(
    validated.success ? "info" : "warn",
    {
      operation: "capture_order",
      internalOrderId: expectedOrder.id,
      paypalOrderId,
      captureId: validated.captureId,
      httpStatus: response.status,
      transition: validated.success
        ? `CAPTURE_${validated.status}`
        : `VALIDATION_FAILED:${validated.status}`,
      detail: validated.error,
    }
  );

  return validated;
}

/**
 * Cryptographically verifies an incoming PayPal webhook event.
 *
 * Fails closed when PAYPAL_WEBHOOK_ID or required headers are absent.
 */
export async function verifyPaypalWebhookSignature({
  transmissionId,
  transmissionTime,
  certUrl,
  authAlgo,
  transmissionSig,
  webhookEvent,
}: {
  transmissionId: string | null;
  transmissionTime: string | null;
  certUrl: string | null;
  authAlgo: string | null;
  transmissionSig: string | null;
  webhookEvent: unknown;
}): Promise<{
  configured: boolean;
  verified: boolean;
  reason?: string;
}> {
  const webhookId = (
    process.env.PAYPAL_WEBHOOK_ID || ""
  ).trim();

  if (!isPaypalConfigured || !webhookId) {
    return {
      configured: false,
      verified: false,
      reason:
        "PAYPAL_WEBHOOK_ID is not configured on this server.",
    };
  }

  if (
    !transmissionId ||
    !transmissionTime ||
    !certUrl ||
    !authAlgo ||
    !transmissionSig
  ) {
    return {
      configured: true,
      verified: false,
      reason:
        "Missing required PayPal webhook signature headers.",
    };
  }

  const response = await paypalFetch<{
    verification_status?: string;
  }>(
    "/v1/notifications/verify-webhook-signature",
    {
      method: "POST",

      body: JSON.stringify({
        auth_algo: authAlgo,
        cert_url: certUrl,
        transmission_id: transmissionId,
        transmission_sig: transmissionSig,
        transmission_time: transmissionTime,
        webhook_id: webhookId,
        webhook_event: webhookEvent,
      }),
    }
  );

  const verified =
    response.ok &&
    response.data?.verification_status === "SUCCESS";

  logPaypalEvent(
    verified ? "info" : "warn",
    {
      operation: "verify_webhook_signature",
      httpStatus: response.status,
      transition: verified
        ? "WEBHOOK_VERIFIED"
        : `WEBHOOK_INVALID:${response.data?.verification_status || "UNKNOWN"
        }`,
    }
  );

  return {
    configured: true,
    verified,
    reason: verified
      ? undefined
      : "PayPal webhook signature verification failed.",
  };
}