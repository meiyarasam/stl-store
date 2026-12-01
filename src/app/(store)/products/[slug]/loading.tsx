export default function ProductDetailLoading() {
  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-6 sm:py-10 space-y-8 animate-pulse">
      <div className="h-4 w-64 bg-zinc-200 rounded" />
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10">
        <div className="lg:col-span-7 space-y-6">
          <div className="aspect-[4/3] w-full rounded-xl bg-zinc-100 border border-zinc-200" />
          <div className="space-y-3 pt-4 border-t border-zinc-200">
            <div className="h-6 w-48 bg-zinc-200 rounded" />
            <div className="h-4 w-full bg-zinc-100 rounded" />
            <div className="h-4 w-5/6 bg-zinc-100 rounded" />
          </div>
        </div>
        <div className="lg:col-span-5 space-y-5">
          <div className="h-4 w-24 bg-zinc-200 rounded" />
          <div className="h-8 w-3/4 bg-zinc-200 rounded" />
          <div className="h-4 w-full bg-zinc-100 rounded" />
          <div className="bg-white rounded-xl border border-zinc-200 p-6 space-y-4">
            <div className="h-8 w-28 bg-zinc-200 rounded" />
            <div className="h-12 w-full bg-zinc-200 rounded-lg" />
            <div className="h-12 w-full bg-zinc-100 rounded-lg" />
          </div>
        </div>
      </div>
    </div>
  );
}
