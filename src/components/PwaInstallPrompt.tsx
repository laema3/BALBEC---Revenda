import { Check } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { usePWAInstall } from '../hooks/usePWAInstall';

/**
 * Componente silencioso que exibe apenas um aviso rápido de confirmação
 * assim que o aplicativo é instalado via botão "Instalar App" na navegação.
 */
export function PwaInstallPrompt() {
  const location = useLocation();
  const { justInstalled } = usePWAInstall();

  const isSuppressedRoute =
    location.pathname.startsWith('/tv') || location.pathname.startsWith('/admin');

  if (isSuppressedRoute || !justInstalled) {
    return null;
  }

  return (
    <div className="fixed top-5 left-1/2 -translate-x-1/2 z-[9999] bg-emerald-700 text-white px-5 py-3 rounded-2xl shadow-2xl flex items-center gap-3 border border-emerald-500 print:hidden">
      <div className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center shrink-0">
        <Check className="w-5 h-5 text-white" />
      </div>
      <div>
        <p className="font-bold text-sm">Aplicativo instalado com sucesso!</p>
        <p className="text-xs text-emerald-100">
          O ícone da BALBEC já foi salvo na sua tela inicial / área de trabalho.
        </p>
      </div>
    </div>
  );
}
