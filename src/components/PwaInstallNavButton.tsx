import React, { useState, useEffect, useRef } from 'react';
import { Download, Share2, Check, Copy, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PwaInstallNavButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, isInAppBrowser, isInstalling, install } = usePWAInstall();
  const [showTip, setShowTip] = useState(false);
  const [copied, setCopied] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showTip) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setShowTip(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [showTip]);

  // Já instalado / rodando como app: oculta o botão automaticamente
  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    // Dispara a instalação nativa imediatamente (Chrome / Edge / Android / Desktop)
    if (isInstallable) {
      setShowTip(false);
      const outcome = await install();
      if (outcome !== 'unavailable') {
        return;
      }
    }

    // Fallback mínimo em formato de balãozinho para iPhone/Safari ou navegador embutido
    setShowTip((prev) => !prev);
  };

  const handleCopyUrl = () => {
    try {
      navigator.clipboard.writeText(window.location.origin + '/');
    } catch {}
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2500);
  };

  return (
    <div ref={containerRef} className="relative inline-flex items-center shrink-0">
      <button
        type="button"
        onClick={handleClick}
        disabled={isInstalling}
        title="Instalar aplicativo direto na tela inicial / área de trabalho"
        className="inline-flex items-center gap-1.5 px-3 py-1 bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-stone-950 rounded-full font-extrabold text-[11px] sm:text-xs transition-all cursor-pointer shadow-sm border border-emerald-300/80 whitespace-nowrap disabled:opacity-70"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>{isInstalling ? 'Instalando...' : 'Instalar App'}</span>
      </button>

      {showTip && (
        <div
          role="dialog"
          aria-label="Como instalar o aplicativo"
          className="fixed sm:absolute left-3 right-3 sm:left-auto sm:right-0 top-11 sm:top-full sm:mt-2 z-[9995] sm:w-72 bg-white text-stone-800 rounded-2xl shadow-2xl border border-stone-200 p-3.5 text-xs"
        >
          <div className="flex items-start justify-between gap-2 mb-1.5">
            <span className="font-black text-stone-900 text-xs">
              {isInAppBrowser
                ? 'Abra no Chrome ou Safari'
                : isIOS
                ? 'Instalar no iPhone / iPad'
                : 'Instalar na Área de Trabalho'}
            </span>
            <button
              type="button"
              onClick={() => setShowTip(false)}
              className="p-0.5 text-stone-400 hover:text-stone-700 cursor-pointer rounded"
              aria-label="Fechar"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {isInAppBrowser ? (
            <div className="space-y-2">
              <p className="text-[11px] text-stone-600 leading-snug">
                Você está no navegador interno do app. Copie o link e abra no <strong>Chrome</strong> ou <strong>Safari</strong> para instalar em 1 toque.
              </p>
              <button
                type="button"
                onClick={handleCopyUrl}
                className="w-full py-1.5 px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Link copiado!' : 'Copiar link do App'}</span>
              </button>
            </div>
          ) : isIOS ? (
            <p className="text-[11px] text-stone-600 leading-relaxed">
              No Safari, toque em{' '}
              <span className="inline-flex items-center gap-0.5 font-bold text-blue-700">
                <Share2 className="w-3 h-3 inline" /> Compartilhar
              </span>{' '}
              e escolha <strong>&ldquo;Adicionar à Tela de Início&rdquo;</strong>.
            </p>
          ) : (
            <p className="text-[11px] text-stone-600 leading-relaxed">
              Clique no ícone de <strong>instalar</strong> na barra de endereço do Chrome/Edge para salvar direto na área de trabalho (ou atualize a página se acabou de abrir).
            </p>
          )}
        </div>
      )}
    </div>
  );
};
