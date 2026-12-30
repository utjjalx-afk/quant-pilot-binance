import { useEffect, useState } from "react";
import { useStore } from "../store/useStore";
import { Glass } from "../components/Glass";
import { api, post, put } from "../lib/api";
import type { Rules } from "../lib/types";

const SAFE_RULE_FIELDS: { k: keyof Rules; label: string; tip: string; step: number }[] = [
  { k: "fixed_lot_size", label: "Fixed Lot Size (0 = Auto Risk%)", tip: "Set > 0 (e.g. 0.05) to trade a fixed lot size, or 0 for automatic Risk% sizing.", step: 0.01 },
  { k: "risk_per_trade_pct", label: "Risk per trade %", tip: "Share of equity risked per trade (0.1% - 2.0%) when Fixed Lot = 0.", step: 0.1 },
  { k: "max_risk_per_trade_pct", label: "Max risk per trade %", tip: "Hard ceiling per trade (max 2.0%).", step: 0.1 },
  { k: "daily_drawdown_kill_pct", label: "Daily drawdown kill %", tip: "Stops new trades if today's drawdown hits this %.", step: 0.5 },
  { k: "max_open_trades", label: "Max open trades (Total)", tip: "Maximum simultaneous paper positions across all symbols.", step: 1 },
  { k: "max_open_btc", label: "Max open BTC", tip: "Maximum simultaneous open positions on BTCUSD.", step: 1 },
  { k: "max_open_xau", label: "Max open PAXG (XAU)", tip: "Maximum simultaneous open positions on PAXG / XAUUSD.", step: 1 },
  { k: "max_open_per_strategy", label: "Max open per strategy", tip: "Maximum simultaneous open positions per strategy on a symbol.", step: 1 },
  { k: "min_confidence", label: "Minimum confidence (1-10)", tip: "Minimum Analyst confidence required (QuantDesk = 8-9).", step: 1 },
  { k: "cooldown_minutes", label: "Cooldown (minutes)", tip: "Wait time before re-entering the same strategy signal.", step: 5 },
];

export function SettingsView() {
  const { rules, beginner, set, optionsLot, setOptionsLot } = useStore();
  const [rDraft, setRDraft] = useState<Rules | null>(rules);
  const [errors, setErrors] = useState<string[]>([]);
  const [resetAmt, setResetAmt] = useState<number>(10000);
  const [resetting, setResetting] = useState(false);
  const [optResetAmt, setOptResetAmt] = useState<number>(10000);
  const [optBotId, setOptBotId] = useState<"bot_4h" | "bot_1d" | "both">("both");
  const [optResetting, setOptResetting] = useState(false);

  // LLM Config state
  const [provider, setProvider] = useState("mock");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [apiKeySet, setApiKeySet] = useState(false);
  const [model, setModel] = useState("xkiro");
  const [modelsList, setModelsList] = useState<string[]>([]);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [llmMode, setLlmMode] = useState("mock");

  useEffect(() => {
    setRDraft(rules);
  }, [rules]);

  useEffect(() => {
    api<{ ok: boolean; provider: string; base_url: string; model: string; api_key_set: boolean; mode: string }>("/api/llm")
      .then((d) => {
        if (d.ok) {
          setProvider(d.provider || "mock");
          setBaseUrl(d.base_url || "");
          setModel(d.model || "xkiro");
          setApiKeySet(d.api_key_set);
          setLlmMode(d.mode || "mock");
        }
      })
      .catch(() => undefined);
  }, []);

  const saveRules = async () => {
    if (!rDraft) return;
    const res = await put<{ ok: boolean; errors: string[]; rules: Rules }>("/api/settings", { rules: rDraft });
    if (!res.ok) {
      setErrors(res.errors);
      useStore.getState().pushToast({ level: "warning", title: "Validation error", message: res.errors[0] });
    } else {
      setErrors([]);
      set({ rules: res.rules });
      useStore.getState().pushToast({ level: "success", title: "Risk Guardrails saved", message: "AEGIS rules updated." });
    }
  };

  const resetPaper = async () => {
    setResetting(true);
    try {
      const res = await post<{ ok: boolean; balance: number }>("/api/paper/reset", { starting_balance: resetAmt });
      if (res.ok) {
        useStore.getState().set({ positions: [], equity: [{ time: Math.floor(Date.now() / 1000), equity: res.balance }] });
        useStore.getState().pushToast({ level: "success", title: "Futures Paper Balance Set", message: `Balance set to $${res.balance.toLocaleString()}` });
      }
    } finally {
      setResetting(false);
    }
  };

  const resetOptionsPaper = async () => {
    setOptResetting(true);
    try {
      const targets = optBotId === "both" ? ["bot_4h", "bot_1d"] : [optBotId];
      await Promise.all(
        targets.map((bid) => post<{ ok: boolean; capital: number }>("/api/options/reset", { starting_balance: optResetAmt, bot_id: bid })),
      );
      useStore.getState().pushToast({
        level: "success",
        title: "Options Paper Balance Set",
        message: `${optBotId === "both" ? "Both Option Bots" : optBotId} set to $${optResetAmt.toLocaleString()}`,
      });
    } finally {
      setOptResetting(false);
    }
  };

  const fetchModels = async () => {
    setFetchingModels(true);
    try {
      const res = await post<{ ok: boolean; models: string[]; message?: string }>("/api/llm/models", {
        provider,
        base_url: baseUrl,
        api_key: apiKey,
      });
      if (res.ok && res.models.length > 0) {
        setModelsList(res.models);
        if (!res.models.includes(model)) setModel(res.models[0]);
        useStore.getState().pushToast({ level: "success", title: "Models fetched", message: `${res.models.length} models loaded.` });
      } else {
        useStore.getState().pushToast({ level: "warning", title: "Fetch models", message: res.message ?? "No models returned." });
      }
    } finally {
      setFetchingModels(false);
    }
  };

  const saveLlm = async () => {
    const res = await put<{ ok: boolean; mode: string }>("/api/llm", {
      provider,
      base_url: baseUrl,
      api_key: apiKey,
      model,
    });
    if (res.ok) {
      setLlmMode(res.mode);
      set({ analystMode: res.mode });
      if (apiKey) setApiKeySet(true);
      setApiKey("");
      useStore.getState().pushToast({ level: "success", title: "LLM Config Applied", message: `Analyst mode: ${res.mode}` });
    }
  };

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto pr-1">
      {/* LLM Config Card */}
      <Glass className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-white">LLM Analyst Configuration (Optional)</h2>
            <p className="text-[11.5px] text-slate-400">
              Works 100% offline in Rule-Based mode. Connect <code className="text-cyan-300">xkiro</code>, OpenAI-compatible API, or Claude if desired.
            </p>
          </div>
          <span className="rounded-md border border-cyan-400/30 bg-cyan-500/10 px-2.5 py-1 font-mono text-[11px] text-cyan-200">
            Active: {llmMode}
          </span>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
          <label className="text-xs text-slate-300">
            Provider
            <select
              className="input mt-1 py-1.5"
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
            >
              <option value="mock">Rule-Based QuantDesk (No API Key Needed)</option>
              <option value="openai_compat">xkiro / OpenAI-Compatible Endpoint</option>
              <option value="anthropic">Anthropic Claude</option>
            </select>
          </label>

          {provider === "openai_compat" && (
            <label className="text-xs text-slate-300">
              Base URL (e.g. http://localhost:PORT/v1)
              <input
                className="input mt-1 py-1.5"
                placeholder="http://localhost:8000/v1"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
              />
            </label>
          )}

          {provider !== "mock" && (
            <label className="text-xs text-slate-300">
              API Key {apiKeySet ? <span className="text-emerald-300">(Saved ✓)</span> : null}
              <input
                type="password"
                className="input mt-1 py-1.5"
                placeholder={apiKeySet ? "•••••••• (leave blank to keep)" : "Enter API key"}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
            </label>
          )}

          {provider !== "mock" && (
            <div className="text-xs text-slate-300">
              <div className="flex items-center justify-between">
                <span>Model</span>
                <button
                  type="button"
                  onClick={fetchModels}
                  disabled={fetchingModels}
                  className="text-[11px] font-semibold text-cyan-300 hover:text-cyan-200"
                >
                  {fetchingModels ? "Fetching..." : "↻ Fetch Models"}
                </button>
              </div>
              {modelsList.length > 0 ? (
                <select className="input mt-1 py-1.5" value={model} onChange={(e) => setModel(e.target.value)}>
                  {modelsList.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              ) : (
                <input
                  className="input mt-1 py-1.5"
                  placeholder="xkiro"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                />
              )}
            </div>
          )}
        </div>

        <div className="mt-3 flex items-center gap-2">
          <button onClick={saveLlm} className="btn-primary px-4 py-1.5 text-xs">Save &amp; Apply LLM</button>
        </div>
      </Glass>

      {/* Futures & Options Lot Size Selector */}
      <Glass className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-white">Futures &amp; Options Lot Size</h2>
            <p className="text-[11.5px] text-slate-400">
              Set fixed lot size for Binance Futures (<code className="text-cyan-300">BTCUSDT / PAXGUSDT</code>) and BTC Options Desk.
            </p>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* Futures Lot Size */}
          <div className="rounded-xl border border-white/[0.08] bg-black/25 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-cyan-200">Futures Lot Size (0 = Auto Risk%)</span>
              <span className="num font-mono text-xs text-white">
                {rDraft ? ((rDraft.fixed_lot_size ?? 0) > 0 ? `${rDraft.fixed_lot_size} lots` : "Auto Risk%") : "…"}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[0, 0.01, 0.05, 0.1, 0.25, 0.5, 1.0].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => rDraft && setRDraft({ ...rDraft, fixed_lot_size: v })}
                  className={`rounded-lg border px-2 py-1 font-mono text-[11px] ${
                    rDraft?.fixed_lot_size === v
                      ? "border-cyan-400/50 bg-cyan-500/20 text-cyan-200"
                      : "border-white/10 bg-white/5 text-slate-300 hover:text-white"
                  }`}
                >
                  {v === 0 ? "Auto" : v}
                </button>
              ))}
            </div>
            {rDraft && (
              <div className="mt-2.5 flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  step={0.01}
                  className="input w-28 py-1 text-xs"
                  value={rDraft.fixed_lot_size}
                  onChange={(e) => setRDraft({ ...rDraft, fixed_lot_size: Math.max(0, Number(e.target.value)) })}
                />
                <button type="button" onClick={saveRules} className="btn-primary px-3 py-1.5 text-xs">
                  Apply Futures Lot
                </button>
              </div>
            )}
          </div>

          {/* Options Lot Size */}
          <div className="rounded-xl border border-white/[0.08] bg-black/25 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-violet-200">BTC Options Lot Size (BTC)</span>
              <span className="num font-mono text-xs text-white">{optionsLot} BTC</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[0.05, 0.1, 0.25, 0.5, 1.0].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => {
                    setOptionsLot(v);
                    void post("/api/auto-trading", { options_lot: v });
                    useStore.getState().pushToast({ level: "success", title: "Options Lot Updated", message: `Default Options lot size set to ${v} BTC` });
                  }}
                  className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] ${
                    optionsLot === v
                      ? "border-violet-400/50 bg-violet-500/20 text-violet-200"
                      : "border-white/10 bg-white/5 text-slate-300 hover:text-white"
                  }`}
                >
                  {v} BTC
                </button>
              ))}
            </div>
            <div className="mt-2.5 flex items-center gap-2">
              <input
                type="number"
                min={0.01}
                max={2.0}
                step={0.01}
                className="input w-28 py-1 text-xs"
                value={optionsLot}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setOptionsLot(v);
                  void post("/api/auto-trading", { options_lot: v });
                }}
              />
              <span className="text-[11px] text-slate-400">Synced with Option Desk</span>
            </div>
          </div>
        </div>
      </Glass>

      {/* Safe AEGIS Risk Guardrails */}
      <Glass className="p-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-white">AEGIS Risk Guardrails (Binance Paper)</h2>
            <p className="text-[11.5px] text-slate-400">
              Old Liquidity Sweep &amp; MT5 settings removed so QuantDesk strategies cannot be accidentally broken.
            </p>
          </div>
          <span className="rounded border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-slate-300">
            UI Mode: {beginner ? "Beginner" : "Pro"}
          </span>
        </div>

        {!!errors.length && (
          <div className="mt-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2 text-xs text-rose-200">
            {errors.join(" ")}
          </div>
        )}

        {rDraft && (
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {SAFE_RULE_FIELDS.map((f) => (
              <label key={f.k} title={f.tip} className="text-xs text-slate-300">
                {f.label}
                <input
                  type="number"
                  step={f.step}
                  className="input mt-1 py-1.5"
                  value={rDraft[f.k] as number}
                  onChange={(e) => setRDraft({ ...rDraft, [f.k]: Number(e.target.value) })}
                />
                <div className="mt-0.5 text-[10px] text-slate-500">{f.tip}</div>
              </label>
            ))}
          </div>
        )}

        <div className="mt-4 flex items-center gap-2">
          <button onClick={saveRules} className="btn-primary px-4 py-1.5 text-xs">Save Risk &amp; Lot Size</button>
        </div>
      </Glass>

      {/* Paper Account Balance Set / Edit (Futures & Options) */}
      <Glass className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-white">Paper Amount Set &amp; Edit (Futures &amp; Options)</h2>
            <p className="text-[11.5px] text-slate-400">
              Set custom starting paper capital for Futures Desk and BTC Options Bots.
            </p>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* Futures Paper Capital */}
          <div className="rounded-xl border border-white/[0.08] bg-black/25 p-3">
            <div className="text-xs font-semibold text-cyan-200">Futures Paper Capital ($)</div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[1000, 5000, 10000, 25000, 50000].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setResetAmt(amt)}
                  className={`rounded-lg border px-2 py-1 text-[11px] font-mono ${resetAmt === amt ? "border-cyan-400/50 bg-cyan-500/15 text-cyan-200" : "border-white/10 bg-white/5 text-slate-300"}`}
                >
                  ${amt.toLocaleString()}
                </button>
              ))}
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <input
                type="number"
                min={100}
                step={500}
                className="input w-32 py-1.5 text-xs"
                value={resetAmt}
                onChange={(e) => setResetAmt(Number(e.target.value))}
              />
              <button
                type="button"
                disabled={resetting}
                onClick={resetPaper}
                className="btn-danger px-3.5 py-1.5 text-xs"
              >
                {resetting ? "Setting..." : "Set Futures Amount"}
              </button>
            </div>
          </div>

          {/* Options Paper Capital */}
          <div className="rounded-xl border border-white/[0.08] bg-black/25 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-violet-200">BTC Options Paper Capital ($)</span>
              <select
                className="input w-auto py-0.5 text-[11px]"
                value={optBotId}
                onChange={(e) => setOptBotId(e.target.value as "bot_4h" | "bot_1d" | "both")}
              >
                <option value="both">Both Bots (4H + 1D)</option>
                <option value="bot_4h">Bot 1: 4H_Base</option>
                <option value="bot_1d">Bot 2: 1D_Pure</option>
              </select>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[1000, 5000, 10000, 25000, 50000].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setOptResetAmt(amt)}
                  className={`rounded-lg border px-2 py-1 text-[11px] font-mono ${optResetAmt === amt ? "border-violet-400/50 bg-violet-500/15 text-violet-200" : "border-white/10 bg-white/5 text-slate-300"}`}
                >
                  ${amt.toLocaleString()}
                </button>
              ))}
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <input
                type="number"
                min={100}
                step={500}
                className="input w-32 py-1.5 text-xs"
                value={optResetAmt}
                onChange={(e) => setOptResetAmt(Number(e.target.value))}
              />
              <button
                type="button"
                disabled={optResetting}
                onClick={resetOptionsPaper}
                className="btn-danger px-3.5 py-1.5 text-xs"
              >
                {optResetting ? "Setting..." : "Set Options Amount"}
              </button>
            </div>
          </div>
        </div>
      </Glass>
    </div>
  );
}
