import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth/authOptions";
import { paypalCreateOrderSchema } from "@/schemas";
import { createPendingOrder, attachPaypalOrderId, getOrderById, markOrderPaidAndGenerateDownloads } from "@/lib/database/orders";
import {
  createPaypalOrder,
  getPaypalOrder,
  validateCapturedOrderData,
  extractPaypalApproveUrl,
  formatPaypalCurrencyAmount,
} from "@/services/paypal.service";
import { CurrencyCode } from "@/types";

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json(
        {
          success: false,
          error: "Account required: Please create an account or sign in before initiating payment.",
        },
        { status: 401 }
      );
    }

    const body = await req.json();
    const validated = paypalCreateOrderSchema.parse(body);

    let targetOrder: any = null;
    let internalOrderId = validated.orderId;

    // Case A: Existing internal pending order passed
    if (internalOrderId) {
      targetOrder = await getOrderById(internalOrderId);
      if (!targetOrder) {
        return NextResponse.json({ error: "Order not found" }, { status: 404 });
      }

      // Security: Validate ownership
      const sessionUserEmail = session.user.email?.toLowerCase();
      const orderUserEmail = targetOrder.customerEmail?.toLowerCase();
      const sessionUserId = (session.user as any)?.id;

      if (sessionUserId && targetOrder.userId && targetOrder.userId !== sessionUserId) {
        return NextResponse.json({ error: "Unauthorized access to this order" }, { status: 403 });
      } else if (orderUserEmail && sessionUserEmail && orderUserEmail !== sessionUserEmail) {
        return NextResponse.json({ error: "Unauthorized access to this order" }, { status: 403 });
      }

      // Prevent duplicate processing on already paid orders
      if (targetOrder.paymentStatus === "PAID") {
        return NextResponse.json(
          {
            error: "Order has already been paid",
            redirectUrl: `/payment/success?orderId=${targetOrder.id}`,
          },
          { status: 400 }
        );
      }

      if (targetOrder.paymentStatus !== "PENDING") {
        return NextResponse.json(
          { error: `Cannot initiate PayPal checkout for order in status: ${targetOrder.paymentStatus}` },
          { status: 400 }
        );
      }
    } else {
      // Case B: Create new pending order with server-authoritative pricing
      if (!validated.items || validated.items.length === 0) {
        return NextResponse.json({ error: "Cart items are required" }, { status: 400 });
      }

      const currency = (validated.currency || "USD").toUpperCase();
      if (currency === "INR") {
        return NextResponse.json(
          { error: "INR transactions are processed via Razorpay. PayPal is available for international currencies." },
          { status: 400 }
        );
      }

      if (!["USD", "EUR", "GBP", "CAD", "AUD", "JPY"].includes(currency)) {
        return NextResponse.json(
          { error: `Currency ${currency} is not supported for PayPal payments.` },
          { status: 400 }
        );
      }

      const userEmail = session.user.email || validated.customerEmail || "";
      const userId = (session.user as any)?.id || null;

      const created = await createPendingOrder({
        userId,
        customerEmail: userEmail,
        customerName: validated.customerName || session.user?.name || "Customer",
        customerPhone: validated.customerPhone,
        customerCountry: validated.customerCountry || "US",
        currency: currency as CurrencyCode,
        items: validated.items,
      });

      targetOrder = created.order;
      internalOrderId = created.internalId;
    }

    // Currency check: PayPal does not process domestic INR payments
    if ((targetOrder.currency as string).toUpperCase() === "INR") {
      return NextResponse.json(
        { error: "INR currency is not supported by PayPal for this store. Please use Razorpay." },
        { status: 400 }
      );
    }

    // Derive active site origin so return_url matches localhost, Vercel preview, or production domain
    let requestOrigin: string | undefined;
    try {
      const originHeader = req.headers.get("origin");
      const fwdHost = req.headers.get("x-forwarded-host");
      const fwdProto = req.headers.get("x-forwarded-proto") || "https";
      requestOrigin =
        originHeader ||
        (fwdHost ? `${fwdProto}://${fwdHost}` : new URL(req.url).origin);
    } catch {
      requestOrigin = undefined;
    }

    // Reuse an existing uncaptured PayPal gateway order mapped to this pending internal order when valid
    if (targetOrder.paypalOrderId) {
      try {
        const existingGatewayOrder = await getPaypalOrder(targetOrder.paypalOrderId);
        const gatewayStatus = (existingGatewayOrder?.status || "").toUpperCase();
        const unitAmount = existingGatewayOrder?.purchase_units?.[0]?.amount;
        const expectedAmountStr = formatPaypalCurrencyAmount(targetOrder.total, targetOrder.currency);
        const amountMatches =
          unitAmount?.currency_code?.toUpperCase() === targetOrder.currency.toUpperCase() &&
          unitAmount?.value === expectedAmountStr;

        if (gatewayStatus === "COMPLETED") {
          const verified = validateCapturedOrderData(existingGatewayOrder, targetOrder.paypalOrderId, {
            id: targetOrder.id,
            orderNumber: targetOrder.orderNumber,
            total: targetOrder.total,
            currency: targetOrder.currency,
          });
          if (verified.success && verified.captureId) {
            await markOrderPaidAndGenerateDownloads({
              orderId: targetOrder.id,
              paypalOrderId: targetOrder.paypalOrderId,
              paypalCaptureId: verified.captureId,
              paymentMethod: "PayPal",
              gateway: "PAYPAL",
            });
            return NextResponse.json(
              {
                error: "Order has already been paid",
                redirectUrl: `/payment/success?orderId=${targetOrder.id}`,
              },
              { status: 400 }
            );
          }
        }

        if (
          amountMatches &&
          (gatewayStatus === "CREATED" || gatewayStatus === "PAYER_ACTION_REQUIRED" || gatewayStatus === "APPROVED")
        ) {
          const existingApproveUrl = extractPaypalApproveUrl(existingGatewayOrder.links);
          if (existingApproveUrl) {
            console.info(
              `[PayPal] Reusing pending PayPal order ${existingGatewayOrder.id} for internal order ${targetOrder.id} (status=${gatewayStatus})`
            );
            return NextResponse.json({
              success: true,
              orderId: targetOrder.id,
              orderNumber: targetOrder.orderNumber,
              paypalOrderId: existingGatewayOrder.id,
              approveUrl: existingApproveUrl,
              amount: targetOrder.total,
              currency: targetOrder.currency,
              reused: true,
            });
          }
        }
      } catch (reuseErr: any) {
        console.warn(
          `[PayPal] Could not reuse previous PayPal order ${targetOrder.paypalOrderId} for ${targetOrder.id}:`,
          reuseErr?.message
        );
      }
    }

    // Create PayPal v2 Order
    const paypalOrder = await createPaypalOrder({
      orderId: targetOrder.id,
      orderNumber: targetOrder.orderNumber,
      amount: targetOrder.total,
      currency: targetOrder.currency as CurrencyCode,
      origin: requestOrigin,
      items: targetOrder.items.map((i: any) => ({
        productId: i.productId,
        productTitle: i.productTitle,
        unitPrice: Number(i.unitPrice),
        quantity: i.quantity,
      })),
    });

    // Attach paypalOrderId to database order
    await attachPaypalOrderId(targetOrder.id, paypalOrder.id);

    console.info(
      `[PayPal] Order created: internal=${targetOrder.id}, paypal=${paypalOrder.id}, amount=${targetOrder.total} ${targetOrder.currency}`
    );

    return NextResponse.json({
      success: true,
      orderId: targetOrder.id,
      orderNumber: targetOrder.orderNumber,
      paypalOrderId: paypalOrder.id,
      approveUrl: paypalOrder.approveUrl,
      amount: targetOrder.total,
      currency: targetOrder.currency,
    });
  } catch (err: any) {
    if (err?.errors) {
      return NextResponse.json(
        { error: err.errors[0]?.message || "Validation error" },
        { status: 400 }
      );
    }

    console.error("POST /api/payments/paypal/create error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to create PayPal order" },
      { status: 500 }
    );
  }
}
