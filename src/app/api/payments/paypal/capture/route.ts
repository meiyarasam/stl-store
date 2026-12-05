import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth/authOptions";
import { paypalCaptureOrderSchema } from "@/schemas";
import {
  getOrderById,
  markOrderPaidAndGenerateDownloads,
  recordPaypalPaymentFailure,
} from "@/lib/database/orders";
import { capturePaypalOrder } from "@/services/paypal.service";
import { sendEmail, generateOrderConfirmationEmail } from "@/lib/email/resend";
import { formatPrice } from "@/lib/currency/currencies";

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json(
        { success: false, error: "Authentication required to capture payment." },
        { status: 401 }
      );
    }

    const body = await req.json();
    const validated = paypalCaptureOrderSchema.parse(body);

    const { orderId, paypalOrderId } = validated;

    // 1. Fetch internal order
    const order = await getOrderById(orderId);
    if (!order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    // 2. Validate user ownership
    const sessionUserEmail = session.user.email?.toLowerCase();
    const orderUserEmail = order.customerEmail?.toLowerCase();
    const sessionUserId = (session.user as any)?.id;

    if (sessionUserId && order.userId && order.userId !== sessionUserId) {
      return NextResponse.json({ error: "Unauthorized access to this order" }, { status: 403 });
    } else if (orderUserEmail && sessionUserEmail && orderUserEmail !== sessionUserEmail) {
      return NextResponse.json({ error: "Unauthorized access to this order" }, { status: 403 });
    }

    // 3. Idempotency Check: If already marked as PAID, return success redirect immediately
    if (order.paymentStatus === "PAID") {
      return NextResponse.json({
        success: true,
        message: "Order has already been verified and paid.",
        orderId: order.id,
        orderNumber: order.orderNumber,
        redirectUrl: `/payment/success?orderId=${order.id}`,
      });
    }

    // 4. Validate order is in PENDING state
    if (order.paymentStatus !== "PENDING") {
      return NextResponse.json(
        { error: `Cannot capture payment for order with status: ${order.paymentStatus}` },
        { status: 400 }
      );
    }

    // 5. Anti-tampering check: Verify returned PayPal order ID strictly matches attached database order
    if (!order.paypalOrderId || order.paypalOrderId !== paypalOrderId) {
      console.error(
        `Security alert: PayPal Order mismatch for order ${order.id}. Expected ${order.paypalOrderId}, received ${paypalOrderId}`
      );
      return NextResponse.json(
        { error: "Payment verification failed: Gateway order mismatch." },
        { status: 400 }
      );
    }

    // 6. Execute server-authoritative capture against PayPal REST API v2
    const captureResult = await capturePaypalOrder(paypalOrderId, {
      id: order.id,
      orderNumber: order.orderNumber,
      total: order.total,
      currency: order.currency,
    });

    if (!captureResult.success || !captureResult.captureId) {
      if (captureResult.status !== "COMPLETED") {
        await recordPaypalPaymentFailure({
          orderId: order.id,
          paypalOrderId,
          paypalCaptureId: captureResult.captureId,
          reason: captureResult.error || `PayPal capture status: ${captureResult.status}`,
          markOrderFailed: false,
          rawResponse: captureResult.raw,
        });
      }

      return NextResponse.json(
        {
          error: captureResult.error || "PayPal payment capture failed or was declined.",
          status: captureResult.status,
        },
        { status: 400 }
      );
    }

    // 7. Mark order as PAID, generate downloads, and write to Payment audit table
    const updatedOrder = await markOrderPaidAndGenerateDownloads({
      orderId: order.id,
      paypalOrderId,
      paypalCaptureId: captureResult.captureId,
      paymentMethod: "PayPal",
      gateway: "PAYPAL",
    });

    if (!updatedOrder) {
      return NextResponse.json({ error: "Failed to update order fulfillment records." }, { status: 500 });
    }

    console.info(
      `[PayPal] Capture completed: internal=${updatedOrder.id}, paypal=${paypalOrderId}, capture=${captureResult.captureId}, status=${updatedOrder.paymentStatus}`
    );

    // 8. Dispatch confirmation email asynchronously (does not block response)
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    const downloadPageUrl = `${appUrl}/payment/success?orderId=${updatedOrder.id}`;

    sendEmail({
      to: updatedOrder.customerEmail,
      subject: `Order Confirmed: #${updatedOrder.orderNumber} - Your 3D Files Are Ready!`,
      html: generateOrderConfirmationEmail({
        customerName: updatedOrder.customerName,
        orderNumber: updatedOrder.orderNumber,
        items: updatedOrder.items.map((i) => ({
          title: i.productTitle,
          price: formatPrice(i.total, i.currency),
        })),
        total: formatPrice(updatedOrder.total, updatedOrder.currency),
        currency: updatedOrder.currency,
        downloadUrl: downloadPageUrl,
      }),
    }).catch((emailErr) => console.error("Error sending order confirmation email:", emailErr));

    return NextResponse.json({
      success: true,
      message: "PayPal payment successfully captured and digital downloads released.",
      orderId: updatedOrder.id,
      orderNumber: updatedOrder.orderNumber,
      captureId: captureResult.captureId,
      redirectUrl: `/payment/success?orderId=${updatedOrder.id}`,
    });
  } catch (err: any) {
    if (err?.errors) {
      return NextResponse.json(
        { error: err.errors[0]?.message || "Validation error" },
        { status: 400 }
      );
    }

    console.error("POST /api/payments/paypal/capture error:", err);
    return NextResponse.json(
      { error: err.message || "Internal server error while capturing PayPal payment." },
      { status: 500 }
    );
  }
}
