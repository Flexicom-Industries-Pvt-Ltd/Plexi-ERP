export default function DocumentControlLoading() {
  return (
    <div className="space-y-5 animate-pulse">
      <div className="space-y-2">
        <div className="h-7 w-52 bg-slate-200 rounded-md" />
        <div className="h-4 w-80 bg-slate-100 rounded-md" />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-20 bg-white border border-slate-200 rounded-xl" />
        ))}
      </div>
      <div className="h-16 bg-white border border-slate-200 rounded-xl" />
      <div className="h-96 bg-white border border-slate-200 rounded-xl" />
    </div>
  );
}
