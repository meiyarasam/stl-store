import prisma, { isDatabaseReachable } from "@/lib/database/prisma";
import { getProductById } from "./product.service";
import { CurrencyCode, OrderDTO, OrderStatusType, PaymentStatusType } from "@/types";
import { getEffectiveProductPrice } from "@/lib/currency/currencies";
import {
  saveLocalDevOrder,
  getLocalDevOrder,
  getAllLocalDevOrders,
  getLocalDevOrdersByUser,
  saveLocalDevDownload,
  StoredOrder,
} from "./user.service";

export interface CreateOrderParams {
  userId?: string | null;
  customerEmail: string;
  customerName: string;
  customerPhone?: string | null;
  customerCountry: string;
  currency: CurrencyCode;
  items: {
    productId: string;
    quantity: number;
  }[];
  couponCode?: string;
}

export async function createPendingOrder(params: CreateOrderParams): Promise<{
  order: OrderDTO;
  internalId: string;
  amount: number;
  currency: CurrencyCode;
}> {
  const { customerEmail, customerName, customerPhone, customerCountry, currency, items } = params;

  // 1. Authoritative price calculation on server
  let subtotal = 0;
  const resolvedItems: {
    productId: string;
    productTitle: string;
    productSlug: string;
    currency: CurrencyCode;
    unitPrice: number;
    quantity: number;
    total: number;
  }[] = [];

  for (const item of items) {
    const prod = await getProductById(item.productId);
    if (!prod) {
      throw new Error(`Product not found: ${item.productId}`);
    }

    const { amount } = getEffectiveProductPrice(prod.prices, currency);
    const itemTotal = Number((amount * item.quantity).toFixed(2));
    subtotal += itemTotal;

    resolvedItems.push({
      productId: prod.id,
      productTitle: prod.title,
      productSlug: prod.slug,
      currency,
      unitPrice: amount,
      quantity: item.quantity,
      total: itemTotal,
    });
  }

  const discount = 0;
  const tax = 0;
  const total = Number((subtotal - discount + tax).toFixed(2));
  const orderNumber = `STL-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;

  const dbOnline = await isDatabaseReachable();

  if (dbOnline) {
    try {
      const dbOrder = await prisma.order.create({
        data: {
          orderNumber,
          userId: params.userId || null,
          customerEmail,
          customerName,
          customerPhone,
          customerCountry,
          currency,
          subtotal,
          discount,
          tax,
          total,
          paymentStatus: "PENDING",
          orderStatus: "PROCESSING",
          items: {
            create: resolvedItems.map((i) => ({
              productId: i.productId,
              productTitle: i.productTitle,
              productSlug: i.productSlug,
              currency: i.currency,
              unitPrice: i.unitPrice,
              quantity: i.quantity,
              total: i.total,
            })),
          },
        },
        include: {
          items: true,
        },
      });

      return {
        order: {
          id: dbOrder.id,
          orderNumber: dbOrder.orderNumber,
          userId: dbOrder.userId,
          customerEmail: dbOrder.customerEmail,
          customerName: dbOrder.customerName,
          customerPhone: dbOrder.customerPhone,
          customerCountry: dbOrder.customerCountry,
          currency: dbOrder.currency as CurrencyCode,
          subtotal: Number(dbOrder.subtotal),
          discount: Number(dbOrder.discount),
          tax: Number(dbOrder.tax),
          total: Number(dbOrder.total),
          paymentStatus: dbOrder.paymentStatus as PaymentStatusType,
          orderStatus: dbOrder.orderStatus as OrderStatusType,
          razorpayOrderId: dbOrder.razorpayOrderId,
          createdAt: dbOrder.createdAt.toISOString(),
          items: dbOrder.items.map((i: any) => ({
            id: i.id,
            productId: i.productId,
            productTitle: i.productTitle,
            productSlug: i.productSlug,
            currency: i.currency as CurrencyCode,
            unitPrice: Number(i.unitPrice),
            quantity: i.quantity,
            total: Number(i.total),
          })),
        },
        internalId: dbOrder.id,
        amount: total,
        currency,
      };
    } catch (err) {
      console.warn("Prisma order creation fallback for local development:", err);
    }
  }

  // File-backed local dev store
  const mockId = `order_${Date.now()}`;
  const localOrder: StoredOrder = {
    id: mockId,
    orderNumber,
    userId: params.userId || null,
    customerEmail,
    customerName,
    customerPhone: customerPhone || null,
    customerCountry,
    currency,
    subtotal,
    discount,
    tax,
    total,
    paymentStatus: "PENDING",
    orderStatus: "PROCESSING",
    createdAt: new Date().toISOString(),
    items: resolvedItems.map((i, idx) => ({
      id: `item_${mockId}_${idx}`,
      ...i,
    })),
  };
  saveLocalDevOrder(localOrder);

  return {
    order: {
      ...localOrder,
      currency: localOrder.currency as CurrencyCode,
      paymentStatus: localOrder.paymentStatus as PaymentStatusType,
      orderStatus: localOrder.orderStatus as OrderStatusType,
      items: localOrder.items.map((i: any) => ({ ...i, currency: i.currency as CurrencyCode })),
    },
    internalId: mockId,
    amount: total,
    currency,
  };
}

export async function attachRazorpayOrderId(orderId: string, razorpayOrderId: string) {
  const dbOnline = await isDatabaseReachable();
  if (dbOnline) {
    try {
      await prisma.order.update({
        where: { id: orderId },
        data: { razorpayOrderId },
      });
      return;
    } catch (err) {
      console.warn("attachRazorpayOrderId error:", err);
    }
  }

  const local = getLocalDevOrder(orderId);
  if (local) {
    local.razorpayOrderId = razorpayOrderId;
    saveLocalDevOrder(local);
  }
}

export async function attachPaypalOrderId(orderId: string, paypalOrderId: string) {
  const dbOnline = await isDatabaseReachable();
  if (dbOnline) {
    const updated = await prisma.order.update({
      where: { id: orderId },
      data: { paypalOrderId },
    });
    if (!updated?.paypalOrderId) {
      throw new Error(`Failed to persist PayPal order mapping for order ${orderId}`);
    }
    return;
  }

  const local = getLocalDevOrder(orderId);
  if (local) {
    (local as any).paypalOrderId = paypalOrderId;
    saveLocalDevOrder(local);
    return;
  }

  throw new Error(`Unable to attach PayPal order ID: order ${orderId} not found.`);
}

export async function findOrderByPaypalOrderId(paypalOrderId: string): Promise<OrderDTO | null> {
  if (!paypalOrderId) return null;
  const dbOnline = await isDatabaseReachable();
  if (dbOnline) {
    const o = await prisma.order.findUnique({
      where: { paypalOrderId },
      include: { items: true },
    });
    if (o) {
      return {
        id: o.id,
        orderNumber: o.orderNumber,
        userId: o.userId,
        customerEmail: o.customerEmail,
        customerName: o.customerName,
        customerPhone: o.customerPhone,
        customerCountry: o.customerCountry,
        currency: o.currency as CurrencyCode,
        subtotal: Number(o.subtotal),
        discount: Number(o.discount),
        tax: Number(o.tax),
        total: Number(o.total),
        paymentStatus: o.paymentStatus as PaymentStatusType,
        orderStatus: o.orderStatus as OrderStatusType,
        razorpayOrderId: o.razorpayOrderId,
        razorpayPaymentId: o.razorpayPaymentId,
        paypalOrderId: o.paypalOrderId,
        paypalCaptureId: o.paypalCaptureId,
        paymentMethod: o.paymentMethod,
        paidAt: o.paidAt?.toISOString() || null,
        createdAt: o.createdAt.toISOString(),
        items: o.items.map((i: any) => ({
          id: i.id,
          productId: i.productId,
          productTitle: i.productTitle,
          productSlug: i.productSlug,
          currency: i.currency as CurrencyCode,
          unitPrice: Number(i.unitPrice),
          quantity: i.quantity,
          total: Number(i.total),
        })),
      };
    }
  }

  const allLocal = getAllLocalDevOrders();
  const matchedLocal = allLocal.find((o: any) => o.paypalOrderId === paypalOrderId);
  if (matchedLocal) {
    return {
      ...matchedLocal,
      currency: matchedLocal.currency as CurrencyCode,
      paymentStatus: matchedLocal.paymentStatus as PaymentStatusType,
      orderStatus: matchedLocal.orderStatus as OrderStatusType,
      paypalOrderId: (matchedLocal as any).paypalOrderId || null,
      paypalCaptureId: (matchedLocal as any).paypalCaptureId || null,
      items: matchedLocal.items.map((i: any) => ({ ...i, currency: i.currency as CurrencyCode })),
    };
  }

  return null;
}

export async function recordPaypalPaymentFailure({
  orderId,
  paypalOrderId,
  paypalCaptureId,
  reason,
  markOrderFailed = false,
  rawResponse,
}: {
  orderId: string;
  paypalOrderId?: string;
  paypalCaptureId?: string;
  reason: string;
  markOrderFailed?: boolean;
  rawResponse?: unknown;
}) {
  const dbOnline = await isDatabaseReachable();
  if (!dbOnline) return;

  try {
    const existing = await prisma.order.findUnique({ where: { id: orderId } });
    if (!existing || existing.paymentStatus === "PAID" || existing.paymentStatus === "REFUNDED") {
      return;
    }

    await prisma.$transaction(
      async (tx) => {
        if (markOrderFailed) {
          await tx.order.updateMany({
            where: { id: orderId, paymentStatus: "PENDING" },
            data: { paymentStatus: "FAILED" },
          });
        }

        const existingCapturePayment = paypalCaptureId
          ? await tx.payment.findUnique({ where: { paypalCaptureId } })
          : null;

        if (existingCapturePayment) {
          if (existingCapturePayment.status !== "PAID") {
            await tx.payment.update({
              where: { id: existingCapturePayment.id },
              data: {
                status: "FAILED",
                failureReason: reason.slice(0, 1000),
                rawResponse: rawResponse
                  ? JSON.stringify(rawResponse).slice(0, 4000)
                  : existingCapturePayment.rawResponse,
              },
            });
          }
          return;
        }

        await tx.payment.create({
          data: {
            orderId: existing.id,
            gateway: "PAYPAL",
            paypalOrderId: paypalOrderId || existing.paypalOrderId || null,
            paypalCaptureId: paypalCaptureId || null,
            amount: existing.total,
            currency: existing.currency,
            status: "FAILED",
            paymentMethod: "PayPal",
            failureReason: reason.slice(0, 1000),
            rawResponse: rawResponse ? JSON.stringify(rawResponse).slice(0, 4000) : null,
          },
        });
      },
      { maxWait: 15000, timeout: 25000 }
    );
  } catch (err) {
    console.warn("recordPaypalPaymentFailure notice:", err);
  }
}

export async function markOrderRefunded({
  orderId,
  paypalCaptureId,
  reason,
}: {
  orderId: string;
  paypalCaptureId?: string;
  reason?: string;
}) {
  const dbOnline = await isDatabaseReachable();
  if (!dbOnline) return;

  await prisma.$transaction(
    async (tx) => {
      await tx.order.updateMany({
        where: { id: orderId, paymentStatus: "PAID" },
        data: {
          paymentStatus: "REFUNDED",
          orderStatus: "REFUNDED",
        },
      });

      if (paypalCaptureId) {
        await tx.payment.updateMany({
          where: { orderId, paypalCaptureId },
          data: {
            status: "REFUNDED",
            failureReason: reason || "Refunded via PayPal",
          },
        });
      }
    },
    { maxWait: 15000, timeout: 25000 }
  );
}

export async function markOrderPaidAndGenerateDownloads({
  orderId,
  razorpayPaymentId,
  razorpaySignature,
  paypalOrderId,
  paypalCaptureId,
  paymentMethod = "Razorpay",
  gateway = "RAZORPAY",
}: {
  orderId: string;
  razorpayPaymentId?: string;
  razorpaySignature?: string;
  paypalOrderId?: string;
  paypalCaptureId?: string;
  paymentMethod?: string;
  gateway?: "RAZORPAY" | "PAYPAL";
}): Promise<OrderDTO | null> {
  const dbOnline = await isDatabaseReachable();

  if (dbOnline) {
    // Perform read-only lookups outside the interactive transaction to avoid long RTTs inside PgBouncer
    const [order, existingPayment] = await Promise.all([
      prisma.order.findUnique({
        where: { id: orderId },
        include: {
          items: {
            include: {
              product: {
                include: { files: true },
              },
            },
          },
          downloads: {
            select: { id: true },
          },
        },
      }),
      paypalCaptureId
        ? prisma.payment.findUnique({ where: { paypalCaptureId } })
        : razorpayPaymentId
          ? prisma.payment.findUnique({ where: { razorpayPaymentId } })
          : Promise.resolve(null),
    ]);

    if (order) {
      const toOrderDto = (
        o: typeof order,
        overrides?: Partial<{
          paymentStatus: PaymentStatusType;
          orderStatus: OrderStatusType;
          paymentMethod: string | null;
          paidAt: Date | null;
          razorpayPaymentId: string | null;
          paypalOrderId: string | null;
          paypalCaptureId: string | null;
        }>
      ): OrderDTO => ({
        id: o.id,
        orderNumber: o.orderNumber,
        userId: o.userId,
        customerEmail: o.customerEmail,
        customerName: o.customerName,
        customerPhone: o.customerPhone,
        customerCountry: o.customerCountry,
        currency: o.currency as CurrencyCode,
        subtotal: Number(o.subtotal),
        discount: Number(o.discount),
        tax: Number(o.tax),
        total: Number(o.total),
        paymentStatus: (overrides?.paymentStatus ?? o.paymentStatus) as PaymentStatusType,
        orderStatus: (overrides?.orderStatus ?? o.orderStatus) as OrderStatusType,
        razorpayOrderId: o.razorpayOrderId,
        razorpayPaymentId: overrides?.razorpayPaymentId ?? o.razorpayPaymentId,
        paypalOrderId: overrides?.paypalOrderId ?? o.paypalOrderId,
        paypalCaptureId: overrides?.paypalCaptureId ?? o.paypalCaptureId,
        paymentMethod: overrides?.paymentMethod ?? o.paymentMethod,
        paidAt: (overrides?.paidAt !== undefined ? overrides.paidAt : o.paidAt)?.toISOString() || null,
        createdAt: o.createdAt.toISOString(),
        items: o.items.map((i: any) => ({
          id: i.id,
          productId: i.productId,
          productTitle: i.productTitle,
          productSlug: i.productSlug,
          currency: i.currency as CurrencyCode,
          unitPrice: Number(i.unitPrice),
          quantity: i.quantity,
          total: Number(i.total),
        })),
      });

      if (order.paymentStatus === "PAID" || order.paymentStatus === "REFUNDED") {
        return toOrderDto(order);
      }

      const paidAt = new Date();
      const updateData: any = {
        paymentStatus: "PAID",
        orderStatus: "COMPLETED",
        paymentMethod,
        paidAt,
      };

      if (razorpayPaymentId) updateData.razorpayPaymentId = razorpayPaymentId;
      if (razorpaySignature) updateData.razorpaySignature = razorpaySignature;
      if (paypalOrderId) updateData.paypalOrderId = paypalOrderId;
      if (paypalCaptureId) updateData.paypalCaptureId = paypalCaptureId;

      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 365);

      const downloadRows: {
        orderId: string;
        orderItemId: string;
        productId: string;
        productFileId: string;
        userId: string | null;
        expiresAt: Date;
        maxDownloads: number;
      }[] = [];

      if (order.downloads.length === 0) {
        for (const item of order.items) {
          if (item.product?.files && item.product.files.length > 0) {
            for (const file of item.product.files) {
              downloadRows.push({
                orderId: order.id,
                orderItemId: item.id,
                productId: item.productId,
                productFileId: file.id,
                userId: order.userId,
                expiresAt,
                maxDownloads: 25,
              });
            }
          }
        }
      }

      const claimed = await prisma.$transaction(
        async (tx) => {
          // Atomic conditional claim prevents race conditions, duplicate downloads, or overwriting REFUNDED orders
          const claimResult = await tx.order.updateMany({
            where: {
              id: orderId,
              paymentStatus: { notIn: ["PAID", "REFUNDED"] },
            },
            data: updateData,
          });

          if (claimResult.count === 0) {
            return false;
          }

          if (downloadRows.length > 0) {
            await tx.download.createMany({
              data: downloadRows,
              skipDuplicates: true,
            });
          }

          if (existingPayment) {
            if (existingPayment.status !== "PAID") {
              await tx.payment.update({
                where: { id: existingPayment.id },
                data: {
                  orderId: order.id,
                  gateway: gateway || existingPayment.gateway,
                  paypalOrderId: paypalOrderId || order.paypalOrderId || existingPayment.paypalOrderId,
                  amount: order.total,
                  currency: order.currency,
                  status: "PAID",
                  paymentMethod,
                  failureReason: null,
                },
              });
            }
          } else {
            await tx.payment.create({
              data: {
                orderId: order.id,
                gateway: gateway || (paypalCaptureId ? "PAYPAL" : "RAZORPAY"),
                razorpayOrderId: order.razorpayOrderId || null,
                razorpayPaymentId: razorpayPaymentId || null,
                razorpaySignature: razorpaySignature || null,
                paypalOrderId: paypalOrderId || order.paypalOrderId || null,
                paypalCaptureId: paypalCaptureId || null,
                amount: order.total,
                currency: order.currency,
                status: "PAID",
                paymentMethod,
              },
            });
          }

          return true;
        },
        { maxWait: 15000, timeout: 30000 }
      );

      if (!claimed) {
        return getOrderById(order.id);
      }

      return toOrderDto(order, {
        paymentStatus: "PAID",
        orderStatus: "COMPLETED",
        paymentMethod,
        paidAt,
        razorpayPaymentId: razorpayPaymentId ?? order.razorpayPaymentId,
        paypalOrderId: paypalOrderId ?? order.paypalOrderId,
        paypalCaptureId: paypalCaptureId ?? order.paypalCaptureId,
      });
    }
  }

  // Local file-backed dev order update
  const localOrder = getLocalDevOrder(orderId);
  if (localOrder) {
    if (localOrder.paymentStatus === "PAID") {
      return getOrderById(localOrder.id);
    }
    localOrder.paymentStatus = "PAID";
    localOrder.orderStatus = "COMPLETED";
    if (razorpayPaymentId) localOrder.razorpayPaymentId = razorpayPaymentId;
    if (paypalOrderId) (localOrder as any).paypalOrderId = paypalOrderId;
    if (paypalCaptureId) (localOrder as any).paypalCaptureId = paypalCaptureId;
    localOrder.paymentMethod = paymentMethod;
    saveLocalDevOrder(localOrder);

    // Generate local download tokens for each item
    for (const item of localOrder.items) {
      const prod = await getProductById(item.productId);
      const files = prod?.files || [
        {
          fileName: `${item.productSlug}.stl`,
          fileType: "STL",
          fileSizeBytes: 24500000,
        },
      ];

      for (const f of files) {
        saveLocalDevDownload({
          id: `dl_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          orderId: localOrder.id,
          orderNumber: localOrder.orderNumber,
          userId: localOrder.userId,
          productId: item.productId,
          productTitle: item.productTitle,
          productSlug: item.productSlug,
          fileName: f.fileName,
          fileType: f.fileType,
          fileSizeBytes: Number(f.fileSizeBytes),
          downloadToken: `token_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
          downloadCount: 0,
          maxDownloads: 25,
          expiresAt: new Date(Date.now() + 365 * 86400000).toISOString(),
          isExpired: false,
          createdAt: new Date().toISOString(),
        });
      }
    }

    return {
      ...localOrder,
      currency: localOrder.currency as CurrencyCode,
      paymentStatus: "PAID",
      orderStatus: "COMPLETED",
      items: localOrder.items.map((i: any) => ({ ...i, currency: i.currency as CurrencyCode })),
    };
  }

  return null;
}

export async function getOrderById(id: string): Promise<OrderDTO | null> {
  const dbOnline = await isDatabaseReachable();
  if (dbOnline) {
    try {
      const o = await prisma.order.findUnique({
        where: { id },
        include: {
          items: true,
        },
      });

      if (o) {
        return {
          id: o.id,
          orderNumber: o.orderNumber,
          userId: o.userId,
          customerEmail: o.customerEmail,
          customerName: o.customerName,
          customerPhone: o.customerPhone,
          customerCountry: o.customerCountry,
          currency: o.currency as CurrencyCode,
          subtotal: Number(o.subtotal),
          discount: Number(o.discount),
          tax: Number(o.tax),
          total: Number(o.total),
          paymentStatus: o.paymentStatus as PaymentStatusType,
          orderStatus: o.orderStatus as OrderStatusType,
          razorpayOrderId: o.razorpayOrderId,
          razorpayPaymentId: o.razorpayPaymentId,
          paypalOrderId: o.paypalOrderId,
          paypalCaptureId: o.paypalCaptureId,
          paymentMethod: o.paymentMethod,
          paidAt: o.paidAt?.toISOString() || null,
          createdAt: o.createdAt.toISOString(),
          items: o.items.map((i: any) => ({
            id: i.id,
            productId: i.productId,
            productTitle: i.productTitle,
            productSlug: i.productSlug,
            currency: i.currency as CurrencyCode,
            unitPrice: Number(i.unitPrice),
            quantity: i.quantity,
            total: Number(i.total),
          })),
        };
      }
    } catch (err) {
      console.warn("getOrderById database error:", err);
    }
  }

  const local = getLocalDevOrder(id);
  if (local) {
    return {
      ...local,
      currency: local.currency as CurrencyCode,
      paymentStatus: local.paymentStatus as PaymentStatusType,
      orderStatus: local.orderStatus as OrderStatusType,
      paypalOrderId: (local as any).paypalOrderId || null,
      paypalCaptureId: (local as any).paypalCaptureId || null,
      items: local.items.map((i: any) => ({ ...i, currency: i.currency as CurrencyCode })),
    };
  }

  return null;
}

export async function getUserOrders(userId: string): Promise<OrderDTO[]> {
  const dbOnline = await isDatabaseReachable();
  if (dbOnline) {
    try {
      const orders = await prisma.order.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        include: { items: true },
      });

      if (orders.length > 0) {
        return orders.map((o: any) => ({
          id: o.id,
          orderNumber: o.orderNumber,
          userId: o.userId,
          customerEmail: o.customerEmail,
          customerName: o.customerName,
          customerCountry: o.customerCountry,
          currency: o.currency as CurrencyCode,
          subtotal: Number(o.subtotal),
          discount: Number(o.discount),
          tax: Number(o.tax),
          total: Number(o.total),
          paymentStatus: o.paymentStatus as PaymentStatusType,
          orderStatus: o.orderStatus as OrderStatusType,
          razorpayOrderId: o.razorpayOrderId,
          razorpayPaymentId: o.razorpayPaymentId,
          paypalOrderId: o.paypalOrderId,
          paypalCaptureId: o.paypalCaptureId,
          paymentMethod: o.paymentMethod,
          paidAt: o.paidAt?.toISOString() || null,
          createdAt: o.createdAt.toISOString(),
          items: o.items.map((i: any) => ({
            id: i.id,
            productId: i.productId,
            productTitle: i.productTitle,
            productSlug: i.productSlug,
            currency: i.currency as CurrencyCode,
            unitPrice: Number(i.unitPrice),
            quantity: i.quantity,
            total: Number(i.total),
          })),
        }));
      }
    } catch (err) {
      console.warn("getUserOrders database error:", err);
    }
  }

  const localList = getLocalDevOrdersByUser(userId);
  return localList.map((o: any) => ({
    ...o,
    currency: o.currency as CurrencyCode,
    paymentStatus: o.paymentStatus as PaymentStatusType,
    orderStatus: o.orderStatus as OrderStatusType,
    paypalOrderId: (o as any).paypalOrderId || null,
    paypalCaptureId: (o as any).paypalCaptureId || null,
    items: o.items.map((i: any) => ({ ...i, currency: i.currency as CurrencyCode })),
  }));
}
