import { LogoMark } from "./Logo";

export function Footer() {
  return (
    <footer className="fixed inset-x-0 bottom-0 z-40 flex h-7 items-center justify-between border-t border-white/[0.06] bg-space-950/90 px-3 text-[10px] text-slate-400 backdrop-blur-xl sm:h-8 sm:px-4 sm:text-[11px]">
      <div className="flex items-center gap-2">
        <LogoMark size={16} spin={false} />
        <span className="font-display font-semibold tracking-widest grad-text">QUANT PILOT</span>
        <span className="hidden text-slate-500 sm:inline">· Binance Paper Trading Desk</span>
      </div>
      <span className="font-medium text-amber-200/90">Educational &amp; Paper Trading only. Not financial advice.</span>
    </footer>
  );
}
