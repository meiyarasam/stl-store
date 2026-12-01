export default function AdminLoading() {
  return (
    <div className="min-h-screen bg-zinc-50/50 animate-pulse">
      <div className="h-14 bg-zinc-950 border-b border-zinc-800" />
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
        <div className="h-8 w-64 bg-zinc-200 rounded" />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="h-28 rounded-2xl bg-white border border-zinc-200" />
          ))}
        </div>
        <div className="h-72 rounded-2xl bg-white border border-zinc-200" />
      </div>
    </div>
  );
}
