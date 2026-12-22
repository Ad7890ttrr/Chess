import React, { useEffect, useState } from 'react';
import { Check, Copy, RefreshCw, Wifi } from 'lucide-react';
import type { NetworkInfo } from '../shared/types.ts';
import type { TranslationDict } from '../i18n/translations.ts';

interface Props {
  t: TranslationDict;
  customServerUrl: string | null;
  onConnectServer: (address: string) => void;
  onResetServer: () => void;
}

export const NetworkView: React.FC<Props> = ({
  t,
  customServerUrl,
  onConnectServer,
  onResetServer,
}) => {
  const [info, setInfo] = useState<NetworkInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [hostInput, setHostInput] = useState(customServerUrl ?? '');

  const loadInfo = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/network-info');
      if (res.ok) {
        const data = (await res.json()) as NetworkInfo;
        setInfo(data);
      }
    } catch {
      // keep existing info
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInfo();
  }, []);

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
    } catch {
      // clipboard fallback
    }
  };

  const handleConnect = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = hostInput.trim();
    if (!cleaned) return;
    onConnectServer(cleaned);
  };

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-surface-border pb-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-p8-yellow">{t.networkTitle}</h1>
          <p className="mt-1 text-sm text-p8-silver">{t.networkSubtitle}</p>
        </div>
        <button
          type="button"
          onClick={loadInfo}
          className="flex cursor-pointer items-center gap-2 border-2 border-p8-silver bg-p8-navy px-4 py-2 text-xs font-bold text-p8-white hover:border-p8-yellow hover:text-p8-yellow whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          {t.refresh}
        </button>
      </div>

      {/* Detected Addresses */}
      <section className="border-2 border-surface-border bg-p8-navy p-5">
        <div className="mb-4 flex items-center gap-2 font-display text-lg font-bold text-p8-white">
          <Wifi className="h-4 w-4 text-p8-green" />
          <span>{t.detectedAddresses}</span>
        </div>

        {!info || info.addresses.length === 0 ? (
          <p className="text-sm text-p8-silver">{t.noExternalIps}</p>
        ) : (
          <div className="divide-y-2 divide-surface-border/60">
            {info.addresses.map((addr) => {
              const key = addr.address;
              const isCopied = copiedKey === key;
              return (
                <div
                  key={key}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs text-p8-silver">
                      <span className={addr.isRadmin ? 'font-bold text-p8-green' : 'text-p8-blue'}>
                        {addr.isRadmin ? t.radminDetected : t.lanAddress}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{addr.name}</span>
                    </div>
                    <div className="mt-1 font-bold text-p8-white tabular-nums">{addr.url}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(addr.url, key)}
                    className="flex cursor-pointer items-center gap-1.5 border-2 border-p8-silver bg-surface-raised px-3 py-1.5 text-xs font-bold text-p8-white hover:border-p8-yellow hover:text-p8-yellow whitespace-nowrap shrink-0"
                  >
                    {isCopied ? <Check className="h-3.5 w-3.5 text-p8-green" /> : <Copy className="h-3.5 w-3.5" />}
                    {isCopied ? t.copied : t.copy}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Connect to custom Radmin host */}
      <section className="border-2 border-surface-border bg-p8-navy p-5">
        <h2 className="font-display text-lg font-bold text-p8-white">{t.customServerTitle}</h2>
        <p className="mt-1 text-xs text-p8-silver">{t.customServerHint}</p>

        <form onSubmit={handleConnect} className="mt-4 flex flex-wrap gap-2">
          <input
            type="text"
            value={hostInput}
            onChange={(e) => setHostInput(e.target.value)}
            placeholder={t.customServerPlaceholder}
            className="min-w-[200px] flex-1 border-2 border-surface-border bg-surface-canvas px-3 py-2 text-sm text-p8-white placeholder:text-p8-indigo tabular-nums"
          />
          <button
            type="submit"
            className="cursor-pointer border-2 border-p8-black bg-p8-yellow px-4 py-2 text-xs font-bold text-p8-black hover:bg-p8-green whitespace-nowrap shrink-0"
          >
            {t.connectServer}
          </button>
          {customServerUrl && (
            <button
              type="button"
              onClick={() => {
                setHostInput('');
                onResetServer();
              }}
              className="cursor-pointer border-2 border-p8-silver bg-surface-raised px-4 py-2 text-xs font-bold text-p8-white hover:border-p8-yellow whitespace-nowrap shrink-0"
            >
              {t.resetServer}
            </button>
          )}
        </form>
      </section>

      {/* 3-step Radmin VPN instructions */}
      <section className="border-2 border-surface-border bg-p8-navy p-5">
        <h2 className="font-display text-lg font-bold text-p8-white">{t.howToRadminTitle}</h2>
        <ol className="mt-3 space-y-2 text-sm text-p8-peach">
          <li>{t.howToRadminStep1}</li>
          <li>{t.howToRadminStep2}</li>
          <li>{t.howToRadminStep3}</li>
        </ol>
      </section>
    </div>
  );
};
