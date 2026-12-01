import { NextResponse } from "next/server";
import { getAllProducts } from "@/lib/database/products";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const categorySlug = searchParams.get("category") || undefined;
    const search = searchParams.get("search") || undefined;
    const featuredOnly = searchParams.get("featured") === "true";
    const sort = (searchParams.get("sort") as any) || "newest";
    const rawLimit = searchParams.get("limit");
    const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : undefined;
    const take = parsedLimit && Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 100) : undefined;

    const products = await getAllProducts({
      categorySlug,
      search,
      featuredOnly,
      sort,
      take,
    });

    return NextResponse.json(
      { success: true, count: products.length, products },
      {
        headers: {
          "Cache-Control": search
            ? "public, s-maxage=15, stale-while-revalidate=60"
            : "public, s-maxage=60, stale-while-revalidate=300",
        },
      }
    );
  } catch (error: any) {
    console.error("GET /api/products error:", error);
    return NextResponse.json(
      {
        success: false,
        error: "Failed to fetch products from database",
        message: error?.message || "Unknown database error",
      },
      { status: 500 }
    );
  }
}
