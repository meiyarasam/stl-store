export default function CategoryLoading() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8 animate-pulse">
      <div className="space-y-3">
        <div className="h-3 w-40 bg-zinc-200 rounded" />
        <div className="h-9 w-64 bg-zinc-200 rounded-lg" />
        <div className="h-4 w-80 max-w-full bg-zinc-100 rounded" />
      </div>
      <div className="border-t border-zinc-200 pt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 sm:gap-8">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div key={idx} className="bg-white rounded-xl border border-zinc-200 overflow-hidden">
            <div className="aspect-[4/3] w-full bg-zinc-100" />
            <div className="p-5 space-y-3">
              <div className="h-5 w-2/3 bg-zinc-200 rounded" />
              <div className="h-3 w-full bg-zinc-100 rounded" />
              <div className="h-9 w-full bg-zinc-100 rounded-md" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
