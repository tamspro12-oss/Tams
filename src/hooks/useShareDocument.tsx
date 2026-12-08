import { useCallback, useState } from "react";
import type { DocumentWhatsAppPayload } from "@/components/ShareWhatsAppDialog";

export function useShareDocument() {
  const [whatsappPayload, setWhatsappPayload] =
    useState<DocumentWhatsAppPayload | null>(null);

  const openWhatsAppShare = useCallback((payload: DocumentWhatsAppPayload) => {
    setWhatsappPayload(payload);
  }, []);

  const closeWhatsAppShare = useCallback(() => {
    setWhatsappPayload(null);
  }, []);

  return {
    whatsappPayload,
    openWhatsAppShare,
    closeWhatsAppShare,
  };
}

