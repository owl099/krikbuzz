import { BottomNav } from '../components/BottomNav.js';

export function ComingSoonPage({ title }: { title: string }) {
  return (
    <div className="mx-auto flex h-full max-w-[390px] flex-col bg-white font-mukta text-ink">
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-5 text-center">
        <h1 className="font-khand text-[23px] font-bold">{title}</h1>
        <p className="text-muted">Coming soon.</p>
      </div>
      <BottomNav />
    </div>
  );
}
