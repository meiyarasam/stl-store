import prisma from "@/lib/database/prisma";
import { unstable_cache } from "next/cache";
import { CurrencyCode, ProductDTO, CategoryDTO } from "@/types";

const STOREFRONT_CACHE_TTL_SECONDS = 300; // 5 minutes; purged on admin mutations via revalidateTag

const PRODUCT_CARD_SELECT = {
  id: true,
  title: true,
  slug: true,
  shortDescription: true,
  categoryId: true,
  supportedPrinters: true,
  licenceType: true,
  isPublished: true,
  isFeatured: true,
  isDeleted: true,
  deletedAt: true,
  viewCount: true,
  downloadCount: true,
  createdAt: true,
  updatedAt: true,
  category: {
    select: {
      id: true,
      name: true,
      slug: true,
      isActive: true,
    },
  },
  prices: {
    select: {
      id: true,
      currency: true,
      amount: true,
      compareAtAmount: true,
      isEnabled: true,
    },
  },
  images: {
    select: {
      id: true,
      url: true,
      altText: true,
      isPrimary: true,
      sortOrder: true,
    },
    orderBy: { sortOrder: "asc" as const },
  },
} as const;

/**
 * Intelligent retry helper for transient database connections / cross-region pooler latency.
 */
async function withDbRetry<T>(operation: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: any;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (err: any) {
      lastError = err;
      const msg = (err?.message || "").toLowerCase();
      const isTransient =
        msg.includes("can't reach database") ||
        msg.includes("timed out") ||
        msg.includes("timeout") ||
        msg.includes("connection closed") ||
        msg.includes("connection pool") ||
        msg.includes("broken pipe") ||
        msg.includes("socket");

      if (attempt < maxRetries && isTransient) {
        const delay = 300 * (attempt + 1);
        console.warn(
          `Database query transient error (attempt ${attempt + 1}/${maxRetries + 1}), retrying in ${delay}ms...`,
          err?.message
        );
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      break;
    }
  }
  throw lastError;
}

export function mapDbProductToDTO(p: any): ProductDTO {
  return {
    id: p.id,
    title: p.title,
    slug: p.slug,
    shortDescription: p.shortDescription || "",
    fullDescription: p.fullDescription || "",
    categoryId: p.categoryId,
    category: p.category
      ? {
          id: p.category.id,
          name: p.category.name,
          slug: p.category.slug,
          isActive: p.category.isActive,
        }
      : undefined,
    supportedPrinters: p.supportedPrinters || "FDM / SLA / Resin",
    printingSettings: p.printingSettings || "",
    licenceType: p.licenceType || "Personal Use Only (Non-Commercial)",
    isPublished: p.isPublished,
    isFeatured: p.isFeatured,
    isDeleted: Boolean(p.isDeleted),
    deletedAt: p.deletedAt ? p.deletedAt.toISOString() : null,
    viewCount: p.viewCount || 0,
    downloadCount: p.downloadCount || 0,
    prices: (p.prices || []).map((pr: any) => ({
      id: pr.id,
      currency: pr.currency as CurrencyCode,
      amount: Number(pr.amount),
      compareAtAmount: pr.compareAtAmount ? Number(pr.compareAtAmount) : null,
      isEnabled: pr.isEnabled ?? true,
    })),
    images: (p.images || []).map((img: any) => ({
      id: img.id,
      url: img.url,
      altText: img.altText || null,
      isPrimary: Boolean(img.isPrimary),
      sortOrder: img.sortOrder || 0,
    })),
    files: (p.files || []).map((f: any) => ({
      id: f.id,
      fileName: f.fileName,
      fileType: f.fileType,
      fileSizeBytes: Number(f.fileSizeBytes || 0),
      storagePath: f.storagePath,
      isDownloadable: f.isDownloadable ?? true,
      version: f.version || "1.0",
    })),
    createdAt: p.createdAt ? p.createdAt.toISOString() : new Date().toISOString(),
    updatedAt: p.updatedAt ? p.updatedAt.toISOString() : new Date().toISOString(),
  };
}

// Kept for backward compatibility if imported elsewhere
export function mapSampleProductToDTO(p: any): ProductDTO {
  return mapDbProductToDTO(p);
}

export async function getAllProducts({
  categorySlug,
  search,
  featuredOnly,
  includeUnpublished = false,
  includeFiles = false,
  sort = "newest",
  take,
  skip,
}: {
  categorySlug?: string;
  search?: string;
  featuredOnly?: boolean;
  includeUnpublished?: boolean;
  includeFiles?: boolean;
  sort?: "newest" | "price-asc" | "price-desc" | "popular";
  take?: number;
  skip?: number;
} = {}): Promise<ProductDTO[]> {
  const fetchProducts = async () =>
    withDbRetry(async () => {
      const where: any = {
        isDeleted: false,
      };

      if (!includeUnpublished) {
        where.isPublished = true;
        // Public product queries must only include products whose category is active (ON)
        where.category = {
          isActive: true,
          ...(categorySlug ? { slug: categorySlug } : {}),
        };
      } else if (categorySlug) {
        where.category = { slug: categorySlug };
      }

      if (search && search.trim()) {
        const q = search.trim();
        where.OR = [
          { title: { contains: q, mode: "insensitive" } },
          { shortDescription: { contains: q, mode: "insensitive" } },
        ];
      }

      if (featuredOnly) {
        where.isFeatured = true;
      }

      let orderBy: any = { createdAt: "desc" };
      if (sort === "popular") {
        orderBy = { downloadCount: "desc" };
      }

      const dbProducts =
        includeUnpublished || includeFiles
          ? await prisma.product.findMany({
              where,
              include: {
                category: true,
                prices: true,
                images: { orderBy: { sortOrder: "asc" } },
                files: true,
              },
              orderBy,
              ...(typeof take === "number" ? { take } : {}),
              ...(typeof skip === "number" ? { skip } : {}),
            })
          : await prisma.product.findMany({
              where,
              select: PRODUCT_CARD_SELECT,
              orderBy,
              ...(typeof take === "number" ? { take } : {}),
              ...(typeof skip === "number" ? { skip } : {}),
            });

      let results = dbProducts.map(mapDbProductToDTO);

      // In-memory price sorting if requested (since prices are across multiple currencies)
      if (sort === "price-asc") {
        results = results.sort((a, b) => {
          const pA = a.prices.find((p) => p.currency === "INR")?.amount || a.prices[0]?.amount || 0;
          const pB = b.prices.find((p) => p.currency === "INR")?.amount || b.prices[0]?.amount || 0;
          return pA - pB;
        });
      } else if (sort === "price-desc") {
        results = results.sort((a, b) => {
          const pA = a.prices.find((p) => p.currency === "INR")?.amount || a.prices[0]?.amount || 0;
          const pB = b.prices.find((p) => p.currency === "INR")?.amount || b.prices[0]?.amount || 0;
          return pB - pA;
        });
      }

      return results;
    });

  // Cache public, non-search catalog queries in Next.js Data Cache (invalidated on admin edits)
  if (!includeUnpublished && !includeFiles && (!search || !search.trim())) {
    const cacheKey = [
      "store-products",
      categorySlug || "all",
      featuredOnly ? "featured" : "all",
      sort,
      String(take ?? "all"),
      String(skip ?? "0"),
    ];
    return unstable_cache(fetchProducts, cacheKey, {
      tags: ["products", "categories"],
      revalidate: STOREFRONT_CACHE_TTL_SECONDS,
    })();
  }

  return fetchProducts();
}

export async function getHomepageData(): Promise<{
  featuredProducts: ProductDTO[];
  newArrivals: ProductDTO[];
  bestSellers: ProductDTO[];
  categories: CategoryDTO[];
}> {
  return unstable_cache(
    async () =>
      withDbRetry(async () => {
        const publicWhere = {
          isDeleted: false,
          isPublished: true,
          category: { isActive: true },
        };

        const [featuredRows, newestRows, bestSellerRows, categories] = await Promise.all([
          prisma.product.findMany({
            where: { ...publicWhere, isFeatured: true },
            select: PRODUCT_CARD_SELECT,
            orderBy: { createdAt: "desc" },
            take: 6,
          }),
          prisma.product.findMany({
            where: publicWhere,
            select: PRODUCT_CARD_SELECT,
            orderBy: { createdAt: "desc" },
            take: 6,
          }),
          prisma.product.findMany({
            where: publicWhere,
            select: PRODUCT_CARD_SELECT,
            orderBy: { downloadCount: "desc" },
            take: 6,
          }),
          getAllCategories(),
        ]);

        const featured = featuredRows.map(mapDbProductToDTO);
        const newArrivals = newestRows.map(mapDbProductToDTO);
        const bestSellers = bestSellerRows.map(mapDbProductToDTO);

        const featuredIds = new Set(featured.map((p) => p.id));
        const backfill = newArrivals.filter((p) => !featuredIds.has(p.id));
        const featuredProducts =
          featured.length > 0 ? [...featured, ...backfill].slice(0, 6) : newArrivals.slice(0, 6);

        return {
          featuredProducts,
          newArrivals,
          bestSellers,
          categories,
        };
      }),
    ["store-homepage-data"],
    { tags: ["products", "categories"], revalidate: STOREFRONT_CACHE_TTL_SECONDS }
  )();
}

export async function getRelatedProducts(
  categoryId: string,
  excludeProductId: string,
  limit = 3
): Promise<ProductDTO[]> {
  return unstable_cache(
    async () =>
      withDbRetry(async () => {
        const rows = await prisma.product.findMany({
          where: {
            isDeleted: false,
            isPublished: true,
            categoryId,
            id: { not: excludeProductId },
            category: { isActive: true },
          },
          select: PRODUCT_CARD_SELECT,
          orderBy: { createdAt: "desc" },
          take: limit,
        });

        return rows.map(mapDbProductToDTO);
      }),
    ["store-related-products", categoryId, excludeProductId, String(limit)],
    { tags: ["products", "categories"], revalidate: STOREFRONT_CACHE_TTL_SECONDS }
  )();
}

export async function getProductBySlug(
  slug: string,
  includeUnpublished = false
): Promise<ProductDTO | null> {
  const fetchBySlug = async () =>
    withDbRetry(async () => {
      const where: any = {
        slug,
        isDeleted: false,
      };

      if (!includeUnpublished) {
        where.isPublished = true;
        where.category = {
          isActive: true,
        };
      }

      const p = await prisma.product.findFirst({
        where,
        include: {
          category: true,
          prices: true,
          images: { orderBy: { sortOrder: "asc" } },
          files: true,
        },
      });

      if (!p) {
        return null;
      }

      return mapDbProductToDTO(p);
    });

  if (!includeUnpublished) {
    return unstable_cache(fetchBySlug, ["store-product-by-slug", slug], {
      tags: ["products", "categories"],
      revalidate: STOREFRONT_CACHE_TTL_SECONDS,
    })();
  }

  return fetchBySlug();
}

export async function getProductById(id: string): Promise<ProductDTO | null> {
  return withDbRetry(async () => {
    const p = await prisma.product.findUnique({
      where: { id },
      include: {
        category: true,
        prices: true,
        images: { orderBy: { sortOrder: "asc" } },
        files: true,
      },
    });

    if (!p || p.isDeleted) {
      return null;
    }

    return mapDbProductToDTO(p);
  });
}

export async function getAllCategories({
  includeInactive = false,
}: {
  includeInactive?: boolean;
} = {}): Promise<CategoryDTO[]> {
  const fetchCategories = async () =>
    withDbRetry(async () => {
      const where: any = {};
      if (!includeInactive) {
        where.isActive = true;
      }

      const dbCats = await prisma.category.findMany({
        where,
        orderBy: { sortOrder: "asc" },
        include: {
          _count: {
            select: {
              products: {
                where: {
                  isDeleted: false,
                  isPublished: true,
                },
              },
            },
          },
        },
      });

      return dbCats.map((c: any) => ({
        id: c.id,
        name: c.name,
        slug: c.slug,
        description: c.description || "",
        image: c.image || "/images/logo.png",
        icon: c.icon || "Folder",
        isFeatured: Boolean(c.isFeatured),
        isActive: Boolean(c.isActive),
        sortOrder: c.sortOrder || 0,
        productCount: c._count?.products || 0,
      }));
    });

  if (!includeInactive) {
    return unstable_cache(fetchCategories, ["store-categories-active"], {
      tags: ["categories", "products"],
      revalidate: STOREFRONT_CACHE_TTL_SECONDS,
    })();
  }

  return fetchCategories();
}

export async function getCategoryBySlug(
  slug: string,
  includeInactive = false
): Promise<CategoryDTO | null> {
  const fetchCategory = async () =>
    withDbRetry(async () => {
      const where: any = { slug };
      if (!includeInactive) {
        where.isActive = true;
      }

      const cat = await prisma.category.findFirst({
        where,
        include: {
          _count: {
            select: {
              products: {
                where: {
                  isDeleted: false,
                  isPublished: true,
                },
              },
            },
          },
        },
      });

      if (!cat) {
        return null;
      }

      return {
        id: cat.id,
        name: cat.name,
        slug: cat.slug,
        description: cat.description || "",
        image: cat.image || "/images/logo.png",
        icon: cat.icon || "Folder",
        isFeatured: Boolean(cat.isFeatured),
        isActive: Boolean(cat.isActive),
        sortOrder: cat.sortOrder || 0,
        productCount: cat._count?.products || 0,
      };
    });

  if (!includeInactive) {
    return unstable_cache(fetchCategory, ["store-category-by-slug", slug], {
      tags: ["categories", "products"],
      revalidate: STOREFRONT_CACHE_TTL_SECONDS,
    })();
  }

  return fetchCategory();
}
