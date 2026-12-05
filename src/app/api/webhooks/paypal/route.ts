import { NextResponse } from "next/server";
import {
  findOrderByPaypalOrderId,
  getOrderById,
  markOrderPaidAndGenerateDownloads,
  markOrderRefunded,
  recordPaypalPaymentFailure,
} from "@/lib/database/orders";
import {
  getPaypalOrder,
  validateCapturedOrderData,
  verifyPaypalWebhookSignature,
} from "@/services/paypal.service";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    let webhookEvent: any;
    try {
      webhookEvent = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: "Invalid JSON webhook payload" }, { status: 400 });
    }

    // 1. Cryptographically verify webhook signature via PayPal REST API
    const verification = await verifyPaypalWebhookSignature({
      transmissionId: req.headers.get("paypal-transmission-id"),
      transmissionTime: req.headers.get("paypal-transmission-time"),
      certUrl: req.headers.get("paypal-cert-url"),
      authAlgo: req.headers.get("paypal-auth-algo"),
      transmissionSig: req.headers.get("paypal-transmission-sig"),
      webhookEvent,
    });

    if (!verification.configured) {
      console.error("[PayPal Webhook] Rejected: PAYPAL_WEBHOOK_ID is not configured.");
      return NextResponse.json(
        { error: verification.reason || "PayPal webhook verification is not configured." },
        { status: 503 }
      );
    }

    if (!verification.verified) {
      console.error("[PayPal Webhook] Signature verification failed:", verification.reason);
      return NextResponse.json(
        { error: verification.reason || "Invalid PayPal webhook signature." },
        { status: 401 }
      );
    }

    const eventType = String(webhookEvent?.event_type || "");
    const eventId = String(webhookEvent?.id || "");
    const resource = webhookEvent?.resource || {};

    console.info(
      `[PayPal Webhook] Verified event received: type=${eventType}, eventId=${eventId}`
    );

    if (eventType === "CHECKOUT.ORDER.APPROVED") {
      // Order approval alone MUST NEVER grant downloads or mark order PAID
      const approvedPaypalOrderId = resource?.id;
      console.info(
        `[PayPal Webhook] CHECKOUT.ORDER.APPROVED logged only (awaiting capture): paypalOrderId=${approvedPaypalOrderId}`
      );
      return NextResponse.json({ received: true, action: "logged_approval_only" });
    }

    const relatedPaypalOrderId: string | undefined =
      resource?.supplementary_data?.related_ids?.order_id ||
      (eventType.startsWith("CHECKOUT.ORDER") ? resource?.id : undefined);

    if (eventType === "PAYMENT.CAPTURE.COMPLETED") {
      const captureId: string | undefined = resource?.id;
      const customInternalOrderId: string | undefined = resource?.custom_id;

      let order = relatedPaypalOrderId
        ? await findOrderByPaypalOrderId(relatedPaypalOrderId)
        : null;

      if (!order && customInternalOrderId) {
        // Fallback lookup by internal reference/orderNumber only if paypalOrderId matches
        const byId = await getOrderById(customInternalOrderId);
        if (byId && (!relatedPaypalOrderId || byId.paypalOrderId === relatedPaypalOrderId)) {
          order = byId;
        }
      }

      if (!order || !relatedPaypalOrderId) {
        console.warn(
          `[PayPal Webhook] Capture completed event could not be matched to an internal order: paypalOrderId=${relatedPaypalOrderId}, captureId=${captureId}`
        );
        return NextResponse.json({ received: true, matched: false });
      }

      if (order.paymentStatus === "PAID" || order.paymentStatus === "REFUNDED") {
        console.info(
          `[PayPal Webhook] Idempotent skip: order=${order.id} status=${order.paymentStatus} (captureId=${captureId})`
        );
        return NextResponse.json({ received: true, idempotent: true });
      }

      // Fetch authoritative order details directly from PayPal REST API before marking PAID
      const authoritativeOrder = await getPaypalOrder(relatedPaypalOrderId);
      const validated = validateCapturedOrderData(authoritativeOrder, relatedPaypalOrderId, {
        id: order.id,
        orderNumber: order.orderNumber,
        total: order.total,
        currency: order.currency,
      });

      if (!validated.success || !validated.captureId) {
        console.error(
          `[PayPal Webhook] Verification mismatch on capture completion: order=${order.id}, paypalOrderId=${relatedPaypalOrderId}, reason=${validated.error}`
        );
        if (validated.status !== "COMPLETED") {
          await recordPaypalPaymentFailure({
            orderId: order.id,
            paypalOrderId: relatedPaypalOrderId,
            paypalCaptureId: captureId,
            reason: validated.error || "Webhook capture verification mismatch",
            markOrderFailed: false,
            rawResponse: authoritativeOrder,
          });
        }
        return NextResponse.json({ received: true, verified: false }, { status: 400 });
      }

      await markOrderPaidAndGenerateDownloads({
        orderId: order.id,
        paypalOrderId: relatedPaypalOrderId,
        paypalCaptureId: validated.captureId,
        paymentMethod: "PayPal Webhook",
        gateway: "PAYPAL",
      });

      console.info(
        `[PayPal Webhook] Order ${order.orderNumber} (${order.id}) marked PAID and downloads released via webhook (captureId=${validated.captureId}).`
      );
      return NextResponse.json({ received: true, status: "PAID" });
    }

    if (
      eventType === "PAYMENT.CAPTURE.DENIED" ||
      eventType === "PAYMENT.CAPTURE.DECLINED"
    ) {
      const order = relatedPaypalOrderId
        ? await findOrderByPaypalOrderId(relatedPaypalOrderId)
        : null;
      if (order && order.paymentStatus === "PENDING") {
        await recordPaypalPaymentFailure({
          orderId: order.id,
          paypalOrderId: relatedPaypalOrderId,
          paypalCaptureId: resource?.id,
          reason: `Webhook ${eventType}`,
          markOrderFailed: true,
          rawResponse: resource,
        });
      }
      return NextResponse.json({ received: true, status: "FAILED" });
    }

    if (eventType === "PAYMENT.CAPTURE.REFUNDED") {
      const order = relatedPaypalOrderId
        ? await findOrderByPaypalOrderId(relatedPaypalOrderId)
        : null;
      if (order) {
        await markOrderRefunded({
          orderId: order.id,
          paypalCaptureId: resource?.id,
          reason: `Webhook ${eventType}`,
        });
      }
      return NextResponse.json({ received: true, status: "REFUNDED" });
    }

    return NextResponse.json({ received: true });
  } catch (err: any) {
    console.error("[PayPal Webhook] Processing error:", err?.message || err);
    return NextResponse.json(
      { error: "PayPal webhook handler failed" },
      { status: 500 }
    );
  }
}
