import React from 'react';
import { Download } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { Button } from '../ui';
import { toast } from 'react-hot-toast';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { canInstall, promptInstall } = usePWAInstall();

  if (!canInstall) return null;

  const handleInstall = async () => {
    const accepted = await promptInstall();
    if (accepted) {
      toast.success('MiniHydro PACCHA instalada como aplicación.');
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => void handleInstall()}
      title="Instalar aplicación PWA"
      className="gap-1.5 border-[#3B82F6]/40 text-[#3B82F6] hover:bg-[#3B82F6]/10"
    >
      <Download className="w-3.5 h-3.5" />
      {!compact && <span className="hidden sm:inline">Instalar App</span>}
    </Button>
  );
}
