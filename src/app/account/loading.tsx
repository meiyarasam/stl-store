export default function AccountLoading() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8 animate-pulse">
      <div className="h-24 rounded-2xl bg-zinc-100 border border-zinc-200" />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {Array.from({ length: 3 }).map((_, idx) => (
          <div key={idx} className="h-24 rounded-xl bg-zinc-100 border border-zinc-200" />
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-7 h-64 rounded-xl bg-zinc-100 border border-zinc-200" />
        <div className="lg:col-span-5 h-64 rounded-xl bg-zinc-100 border border-zinc-200" />
      </div>
    </div>
  );
}
