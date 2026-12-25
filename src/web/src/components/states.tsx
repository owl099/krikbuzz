export function LoadingState() {
  return (
    <div className="flex flex-1 items-center justify-center p-6 font-mukta text-muted" role="status">
      Loading…
    </div>
  );
}

export function ErrorState({ message }: { message: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center font-mukta" role="alert">
      <p className="font-khand text-[23px] font-bold text-wicket">Something went wrong</p>
      <p className="text-muted">{message}</p>
    </div>
  );
}

export function EmptyMatchState({ teamA, teamB }: { teamA: string; teamB: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center font-mukta">
      <p className="font-khand text-[23px] font-bold text-ink">
        {teamA} v {teamB}
      </p>
      <p className="text-muted">Waiting for the first ball…</p>
    </div>
  );
}

export function ReconnectingBanner() {
  return (
    <div className="flex-none bg-soft px-5 py-1.5 text-center font-mukta text-[13px] font-semibold text-muted" role="status">
      Reconnecting…
    </div>
  );
}
