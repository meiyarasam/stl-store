import crypto from "crypto";
import prisma, { isDatabaseReachable } from "@/lib/database/prisma";
import { createSignedDownloadUrl } from "@/lib/storage/supabase";
import {
  getLocalDevDownloads,
  getLocalDevDownloadByToken,
  getLocalDevOrder,
  saveLocalDevDownload,
} from "./user.service";

export interface DownloadStreamTokenPayload {
  downloadId: string;
  orderId: string;
  productFileId?: string;
  storagePath: string;
  fileName: string;
  fileType?: string;
  exp: number;
}

function getStreamSigningSecret(): string {
  return process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || "";
}

export function signDownloadStreamToken(payload: DownloadStreamTokenPayload): string {
  const secret = getStreamSigningSecret();
  if (!secret) {
    throw new Error("Download stream signing secret is not configured.");
  }
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf-8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", secret)
    .update(encodedPayload)
    .digest("base64url");
  return `${encodedPayload}.${sig}`;
}

export function verifyDownloadStreamToken(token: string): DownloadStreamTokenPayload | null {
  const secret = getStreamSigningSecret();
  if (!secret || !token || !token.includes(".")) {
    return null;
  }

  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encodedPayload, providedSig] = parts;

  try {
    const expectedSig = crypto
      .createHmac("sha256", secret)
      .update(encodedPayload)
      .digest("base64url");

    const providedBuf = Buffer.from(providedSig, "utf-8");
    const expectedBuf = Buffer.from(expectedSig, "utf-8");
    if (
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      return null;
    }

    const parsed = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf-8")
    ) as DownloadStreamTokenPayload;

    if (!parsed?.orderId || !parsed?.storagePath || !parsed?.exp || Date.now() > parsed.exp) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

export interface DownloadItemDTO {
  id: string;
  orderId: string;
  orderNumber: string;
  productId: string;
  productTitle: string;
  productSlug: string;
  fileName: string;
  fileType: string;
  fileSizeBytes: number;
  downloadToken: string;
  downloadCount: number;
  maxDownloads: number;
  expiresAt: string;
  isExpired: boolean;
  downloadUrl?: string;
}

export async function getUserDownloads(userId: string): Promise<DownloadItemDTO[]> {
  const dbOnline = await isDatabaseReachable();

  if (dbOnline) {
    try {
      const downloads = await prisma.download.findMany({
        where: {
          userId,
          order: { paymentStatus: "PAID" },
        },
        include: {
          order: true,
          product: true,
          productFile: true,
        },
        orderBy: { createdAt: "desc" },
      });

      if (downloads.length > 0) {
        return downloads.map((d: any) => ({
          id: d.id,
          orderId: d.orderId,
          orderNumber: d.order.orderNumber,
          productId: d.productId,
          productTitle: d.product.title,
          productSlug: d.product.slug,
          fileName: d.productFile.fileName,
          fileType: d.productFile.fileType,
          fileSizeBytes: Number(d.productFile.fileSizeBytes),
          downloadToken: d.downloadToken,
          downloadCount: d.downloadCount,
          maxDownloads: d.maxDownloads,
          expiresAt: d.expiresAt.toISOString(),
          isExpired: d.isExpired || new Date() > d.expiresAt || d.downloadCount >= d.maxDownloads,
        }));
      }
    } catch (err) {
      console.warn("getUserDownloads database notice:", err);
    }
  }

  const localDownloads = getLocalDevDownloads(userId).filter((d: any) => {
    const o = getLocalDevOrder(d.orderId);
    return o?.paymentStatus === "PAID";
  });
  return localDownloads.map((d: any) => ({
    id: d.id,
    orderId: d.orderId,
    orderNumber: d.orderNumber,
    productId: d.productId,
    productTitle: d.productTitle,
    productSlug: d.productSlug,
    fileName: d.fileName,
    fileType: d.fileType,
    fileSizeBytes: d.fileSizeBytes,
    downloadToken: d.downloadToken,
    downloadCount: d.downloadCount,
    maxDownloads: d.maxDownloads,
    expiresAt: d.expiresAt,
    isExpired: d.isExpired,
  }));
}

export async function getOrderDownloads(orderId: string): Promise<DownloadItemDTO[]> {
  const dbOnline = await isDatabaseReachable();

  if (dbOnline) {
    try {
      const downloads = await prisma.download.findMany({
        where: {
          orderId,
          order: { paymentStatus: "PAID" },
        },
        include: {
          order: true,
          product: true,
          productFile: true,
        },
      });

      if (downloads.length > 0) {
        return downloads.map((d: any) => ({
          id: d.id,
          orderId: d.orderId,
          orderNumber: d.order.orderNumber,
          productId: d.productId,
          productTitle: d.product.title,
          productSlug: d.product.slug,
          fileName: d.productFile.fileName,
          fileType: d.productFile.fileType,
          fileSizeBytes: Number(d.productFile.fileSizeBytes),
          downloadToken: d.downloadToken,
          downloadCount: d.downloadCount,
          maxDownloads: d.maxDownloads,
          expiresAt: d.expiresAt.toISOString(),
          isExpired: d.isExpired || new Date() > d.expiresAt || d.downloadCount >= d.maxDownloads,
        }));
      }
      return [];
    } catch (err) {
      console.warn("getOrderDownloads database notice:", err);
      return [];
    }
  }

  // Check local dev store strictly for PAID orders
  const localOrder = getLocalDevOrder(orderId);
  if (!localOrder || localOrder.paymentStatus !== "PAID") {
    return [];
  }

  const localList = getLocalDevDownloads(orderId);
  return localList.map((d: any) => ({
    id: d.id,
    orderId: d.orderId,
    orderNumber: d.orderNumber,
    productId: d.productId,
    productTitle: d.productTitle,
    productSlug: d.productSlug,
    fileName: d.fileName,
    fileType: d.fileType,
    fileSizeBytes: d.fileSizeBytes,
    downloadToken: d.downloadToken,
    downloadCount: d.downloadCount,
    maxDownloads: d.maxDownloads,
    expiresAt: d.expiresAt,
    isExpired: d.isExpired,
  }));
}

export async function processFileDownload({
  downloadToken,
  ipAddress,
  userAgent,
}: {
  downloadToken: string;
  ipAddress?: string;
  userAgent?: string;
}): Promise<{ downloadUrl: string; fileName: string; isStream?: boolean } | { error: string; status: number }> {
  const dbOnline = await isDatabaseReachable();

  if (dbOnline) {
    try {
      const download = await prisma.download.findUnique({
        where: { downloadToken },
        include: {
          order: true,
          productFile: true,
          product: true,
        },
      });

      if (download) {
        if (download.order.paymentStatus !== "PAID") {
          return { error: "Order payment has not been confirmed", status: 403 };
        }

        if (download.isExpired || new Date() > download.expiresAt) {
          return { error: "This download link has expired", status: 410 };
        }

        if (download.downloadCount >= download.maxDownloads) {
          return { error: `Download limit (${download.maxDownloads} attempts) exceeded for this file`, status: 429 };
        }

        await prisma.download.update({
          where: { id: download.id },
          data: {
            downloadCount: { increment: 1 },
            downloadedAt: new Date(),
            ipAddress: ipAddress || download.ipAddress,
            userAgent: userAgent || download.userAgent,
          },
        });

        const signed = await createSignedDownloadUrl(download.productFile.storagePath, 300);
        if (signed.signedUrl) {
          return { downloadUrl: signed.signedUrl, fileName: download.productFile.fileName };
        }

        const streamToken = signDownloadStreamToken({
          downloadId: download.id,
          orderId: download.orderId,
          productFileId: download.productFile.id,
          storagePath: download.productFile.storagePath,
          fileName: download.productFile.fileName,
          fileType: download.productFile.fileType,
          exp: Date.now() + 5 * 60 * 1000,
        });

        return {
          downloadUrl: `/api/downloads/stream?token=${encodeURIComponent(streamToken)}`,
          fileName: download.productFile.fileName,
          isStream: true,
        };
      }
      return { error: "Invalid or expired download link", status: 404 };
    } catch (err) {
      console.warn("processFileDownload database error:", err);
      return { error: "Unable to verify download authorization", status: 500 };
    }
  }

  // Local file-backed download processing (strictly requires PAID order)
  const localDl = getLocalDevDownloadByToken(downloadToken);
  if (localDl) {
    const localOrder = getLocalDevOrder(localDl.orderId);
    if (!localOrder || localOrder.paymentStatus !== "PAID") {
      return { error: "Order payment has not been confirmed", status: 403 };
    }

    localDl.downloadCount += 1;
    saveLocalDevDownload(localDl);
    const streamToken = signDownloadStreamToken({
      downloadId: localDl.id,
      orderId: localDl.orderId,
      storagePath: `products/default/${localDl.fileName}`,
      fileName: localDl.fileName,
      fileType: localDl.fileType,
      exp: Date.now() + 5 * 60 * 1000,
    });
    return {
      downloadUrl: `/api/downloads/stream?token=${encodeURIComponent(streamToken)}`,
      fileName: localDl.fileName,
      isStream: true,
    };
  }

  return { error: "Invalid or expired download link", status: 404 };
}
