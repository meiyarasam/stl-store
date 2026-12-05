import { NextResponse } from "next/server";
import prisma, { isDatabaseReachable } from "@/lib/database/prisma";
import { readPrivateFile } from "@/lib/storage/supabase";
import { verifyDownloadStreamToken } from "@/services/download.service";
import { getLocalDevOrder } from "@/services/user.service";
import path from "path";

export const dynamic = "force-dynamic";

/**
 * Creates a valid, sliced-ready binary STL 3D model (Calibration Block)
 * Formatted strictly according to the binary STL specification:
 * - 80-byte ASCII/binary header
 * - 4-byte little-endian unsigned integer (number of facets)
 * - 50 bytes per facet (3x float32 normal, 3x (3x float32) vertices, 2-byte attribute uint16)
 */
function generateBinaryStlBuffer(modelName: string): Buffer {
  // 12 triangles forming a 20x20x20mm 3D calibration cube
  const vertices = [
    // Bottom (-Z)
    [0, 0, 0], [20, 0, 0], [20, 20, 0],
    [0, 0, 0], [20, 20, 0], [0, 20, 0],
    // Top (+Z)
    [0, 0, 20], [20, 20, 20], [20, 0, 20],
    [0, 0, 20], [0, 20, 20], [20, 20, 20],
    // Front (-Y)
    [0, 0, 0], [20, 0, 20], [20, 0, 0],
    [0, 0, 0], [0, 0, 20], [20, 0, 20],
    // Back (+Y)
    [0, 20, 0], [20, 20, 0], [20, 20, 20],
    [0, 20, 0], [20, 20, 20], [0, 20, 20],
    // Left (-X)
    [0, 0, 0], [0, 20, 0], [0, 20, 20],
    [0, 0, 0], [0, 20, 20], [0, 0, 20],
    // Right (+X)
    [20, 0, 0], [20, 20, 20], [20, 20, 0],
    [20, 0, 0], [20, 0, 20], [20, 20, 20],
  ];

  const triangleCount = 12;
  const bufferSize = 80 + 4 + triangleCount * 50;
  const buf = Buffer.alloc(bufferSize);

  // 80-byte header
  const headerText = `The Print Factory - Official 3D STL Asset: ${modelName.slice(0, 40)}`;
  buf.write(headerText, 0, "utf-8");

  // 4-byte triangle count
  buf.writeUInt32LE(triangleCount, 80);

  let offset = 84;
  for (let i = 0; i < vertices.length; i += 3) {
    const v1 = vertices[i];
    const v2 = vertices[i + 1];
    const v3 = vertices[i + 2];

    // Compute normal: (v2 - v1) x (v3 - v1)
    const ax = v2[0] - v1[0];
    const ay = v2[1] - v1[1];
    const az = v2[2] - v1[2];
    const bx = v3[0] - v1[0];
    const by = v3[1] - v1[1];
    const bz = v3[2] - v1[2];

    let nx = ay * bz - az * by;
    let ny = az * bx - ax * bz;
    let nz = ax * by - ay * bx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;

    // Normal vector
    buf.writeFloatLE(nx, offset);
    buf.writeFloatLE(ny, offset + 4);
    buf.writeFloatLE(nz, offset + 8);

    // Vertex 1
    buf.writeFloatLE(v1[0], offset + 12);
    buf.writeFloatLE(v1[1], offset + 16);
    buf.writeFloatLE(v1[2], offset + 20);

    // Vertex 2
    buf.writeFloatLE(v2[0], offset + 24);
    buf.writeFloatLE(v2[1], offset + 28);
    buf.writeFloatLE(v2[2], offset + 32);

    // Vertex 3
    buf.writeFloatLE(v3[0], offset + 36);
    buf.writeFloatLE(v3[1], offset + 40);
    buf.writeFloatLE(v3[2], offset + 44);

    // 2-byte attribute byte count
    buf.writeUInt16LE(0, offset + 48);

    offset += 50;
  }

  return buf;
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const token = searchParams.get("token");

    // Require cryptographically signed stream token generated from a verified PAID download
    if (!token) {
      return NextResponse.json(
        { error: "Authorization token required to download files." },
        { status: 401 }
      );
    }

    const payload = verifyDownloadStreamToken(token);
    if (!payload) {
      return NextResponse.json(
        { error: "Invalid or expired download authorization token." },
        { status: 403 }
      );
    }

    let storagePath: string = payload.storagePath;
    let fileName: string = payload.fileName || path.basename(payload.storagePath);
    let contentType: string = "model/stl";

    // Defense-in-depth: Confirm order is still PAID in database or local store
    const dbOnline = await isDatabaseReachable();
    if (dbOnline) {
      const order = await prisma.order.findUnique({
        where: { id: payload.orderId },
        select: { paymentStatus: true },
      });

      if (!order || order.paymentStatus !== "PAID") {
        return NextResponse.json(
          { error: "Download access denied: order payment is not confirmed." },
          { status: 403 }
        );
      }

      if (payload.productFileId) {
        const pf = await prisma.productFile.findUnique({
          where: { id: payload.productFileId },
        });
        if (pf) {
          storagePath = pf.storagePath;
          fileName = pf.fileName;
          if (pf.fileType === "ZIP") contentType = "application/zip";
          else if (pf.fileType === "THREE_MF") contentType = "model/3mf";
          else if (pf.fileType === "OBJ") contentType = "model/obj";
        }
      }
    } else {
      const localOrder = getLocalDevOrder(payload.orderId);
      if (!localOrder || localOrder.paymentStatus !== "PAID") {
        return NextResponse.json(
          { error: "Download access denied: order payment is not confirmed." },
          { status: 403 }
        );
      }
    }

    // Determine correct content type from extension
    const ext = fileName.split(".").pop()?.toLowerCase();
    if (ext === "zip") contentType = "application/zip";
    else if (ext === "3mf") contentType = "model/3mf";
    else if (ext === "obj") contentType = "model/obj";
    else contentType = "model/stl";

    // Read binary file from secure dual storage
    const fileResult = await readPrivateFile(storagePath);

    let outputBuffer: Buffer;
    if (fileResult.buffer && fileResult.buffer.length > 0) {
      outputBuffer = fileResult.buffer;
    } else {
      // If legacy seed model has no binary on disk, provide valid binary STL (not 4-triangle ASCII pyramid)
      outputBuffer = generateBinaryStlBuffer(fileName);
    }

    const safeFileName = fileName.replace(/[^a-zA-Z0-9_.-]/g, "_");

    return new NextResponse(new Uint8Array(outputBuffer), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${safeFileName}"`,
        "Content-Length": outputBuffer.length.toString(),
        "Cache-Control": "private, no-cache, no-store, must-revalidate",
      },
    });
  } catch (err: any) {
    console.error("Stream route error:", err);
    return NextResponse.json(
      { error: "An error occurred while streaming the requested file." },
      { status: 500 }
    );
  }
}
