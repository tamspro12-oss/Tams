import React, { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Info,
  Loader2,
  Lock,
  MessageCircle,
  Paperclip,
  Send,
} from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useCurrentAgencyId } from "@/hooks/useCurrentAgencyId";
import { useAgencyBranding } from "@/hooks/useAgencyBranding";
import { useFormKeyboardNav } from "@/hooks/useFormKeyboardNav";
import { toFriendlyMessage } from "@/lib/friendlyError";
import { protectPdfBytesWithPassword } from "@/lib/pdfPasswordProtect";
import { buildShareMessage } from "@/lib/shareMessageBuilder";
import { getShareMessageTemplates } from "@/lib/shareMessageTemplates";
import {
  executeFreeWhatsAppShare,
  isMobileWhatsAppShareDevice,
  logWhatsAppShareAudit,
  normalizeWhatsAppPhone,
  openBlankWhatsAppTab,
  triggerBrowserFileDownloads,
  type WhatsAppDocumentType,
} from "@/lib/whatsappDocumentShare";

export interface WhatsAppAttachmentSpec {
  key: string;
  label: string;
  fileName: string;
  defaultChecked?: boolean;
  buildPdfBytes: () => Promise<Uint8Array>;
}

export interface DocumentWhatsAppPayload {
  documentLabel: string;
  documentType: WhatsAppDocumentType;
  documentTypeLabel?: string | null;
  documentNumber?: string | null;
  defaultPhone?: string | null;
  recipientName?: string | null;
  amount?: number | null;
  currency?: string;
  voucherDirection?: "received" | "paid";
  linkedInvoiceNumber?: string | null;
  periodLabel?: string | null;
  closingBalance?: number | null;
  defaultMessage?: string;
  attachments: WhatsAppAttachmentSpec[];
  onSharedSuccess?: () => void;
}

interface ShareWhatsAppDialogProps {
  payload: DocumentWhatsAppPayload | null;
  onClose: () => void;
}

interface DesktopShareState {
  waUrl: string;
  popupBlocked: boolean;
  fileNames: string[];
  files: File[];
}

export const ShareWhatsAppDialog: React.FC<ShareWhatsAppDialogProps> = ({
  payload,
  onClose,
}) => {
  const { user } = useAuth();
  const { data: agencyId } = useCurrentAgencyId();
  const { branding, getBrandingAsync } = useAgencyBranding();
  const queryClient = useQueryClient();
  const dialogContainerRef = useRef<HTMLDivElement | null>(null);

  const [phoneInput, setPhoneInput] = useState("");
  const [message, setMessage] = useState("");
  const [isMessageManuallyEdited, setIsMessageManuallyEdited] = useState(false);
  const [resolvedAgencyName, setResolvedAgencyName] = useState(branding.agencyName);
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>({});
  const [protectWithPassword, setProtectWithPassword] = useState(false);
  const [pdfPassword, setPdfPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [sending, setSending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [desktopResult, setDesktopResult] = useState<DesktopShareState | null>(null);

  const templates = useMemo(() => getShareMessageTemplates("en"), []);
  const isMobileDevice = useMemo(() => isMobileWhatsAppShareDevice(), []);
  const attachments = useMemo(() => payload?.attachments || [], [payload]);
  const selectedAttachments = useMemo(
    () => attachments.filter((a) => Boolean(checkedMap[a.key])),
    [attachments, checkedMap]
  );
  const selectedAttachmentKeys = useMemo(
    () => selectedAttachments.map((a) => a.key),
    [selectedAttachments]
  );
  const nothingSelected = attachments.length > 0 && selectedAttachments.length === 0;

  const generatedMessage = useMemo(() => {
    if (!payload) return "";
    if (payload.defaultMessage) return payload.defaultMessage;
    return buildShareMessage({
      documentType: payload.documentType,
      documentTypeLabel: payload.documentTypeLabel,
      documentNumber: payload.documentNumber,
      recipientName: payload.recipientName,
      agencyName: resolvedAgencyName,
      amount: payload.amount,
      currency: payload.currency,
      selectedAttachmentKeys,
      voucherDirection: payload.voucherDirection,
      linkedInvoiceNumber: payload.linkedInvoiceNumber,
      periodLabel: payload.periodLabel,
      closingBalance: payload.closingBalance,
    });
  }, [payload, selectedAttachmentKeys, resolvedAgencyName]);

  const phoneCheck = useMemo(() => {
    if (!phoneInput.trim()) return null;
    return normalizeWhatsAppPhone(phoneInput);
  }, [phoneInput]);

  useEffect(() => {
    if (!payload) {
      setPdfPassword("");
      setProtectWithPassword(false);
      setShowPassword(false);
      setDesktopResult(null);
      setFormError(null);
      setIsMessageManuallyEdited(false);
      return;
    }

    const initialChecks: Record<string, boolean> = {};
    payload.attachments.forEach((att) => {
      initialChecks[att.key] = att.defaultChecked !== false;
    });

    setCheckedMap(initialChecks);
    setPhoneInput((payload.defaultPhone || "").trim());
    setIsMessageManuallyEdited(false);
    setResolvedAgencyName(branding.agencyName);
    setProtectWithPassword(false);
    setPdfPassword("");
    setShowPassword(false);
    setDesktopResult(null);
    setFormError(null);
    setSending(false);

    let active = true;
    void getBrandingAsync()
      .then((latest) => {
        if (active && latest?.agencyName) {
          setResolvedAgencyName(latest.agencyName);
        }
      })
      .catch(() => {
        // fallback to already loaded branding
      });
    return () => {
      active = false;
    };
  }, [payload, branding.agencyName, getBrandingAsync]);

  useEffect(() => {
    if (!payload || isMessageManuallyEdited) return;
    setMessage(generatedMessage);
  }, [payload, generatedMessage, isMessageManuallyEdited]);

  const handleClose = () => {
    if (sending) return;
    setPdfPassword("");
    setDesktopResult(null);
    setFormError(null);
    onClose();
  };

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!payload || sending) return;

    setFormError(null);

    if (nothingSelected) {
      const msg = templates.ui.selectAtLeastOnePdf;
      setFormError(msg);
      toast.error(msg);
      return;
    }

    const normalizedPhoneResult = normalizeWhatsAppPhone(phoneInput);
    if (!normalizedPhoneResult.valid || !normalizedPhoneResult.normalized) {
      const msg = normalizedPhoneResult.error || "Please enter a valid WhatsApp phone number.";
      setFormError(msg);
      toast.error(msg);
      return;
    }

    if (protectWithPassword && pdfPassword.trim().length < 4) {
      const msg = "Please enter a PDF password of at least 4 characters.";
      setFormError(msg);
      toast.error(msg);
      return;
    }

    const cleanMessage = message.trim();
    if (!cleanMessage) {
      const msg = "Please enter a message to send with the PDF.";
      setFormError(msg);
      toast.error(msg);
      return;
    }

    const mobileDevice = isMobileWhatsAppShareDevice();
    // On desktop, open a blank tab synchronously on click so popup blockers allow it
    const preOpenedTab = !mobileDevice ? openBlankWhatsAppTab(window) : null;

    setSending(true);
    try {
      // Ensure latest branding is cached before PDF generation
      await getBrandingAsync().catch(() => branding);

      const builtFiles: File[] = [];
      for (const att of selectedAttachments) {
        const rawBytes = await att.buildPdfBytes();
        if (!rawBytes || rawBytes.byteLength === 0) {
          throw new Error(`Could not generate ${att.label}. Please try again.`);
        }

        const finalBytes = protectWithPassword
          ? await protectPdfBytesWithPassword(rawBytes, pdfPassword)
          : rawBytes;

        const pdfBuffer = new Uint8Array(finalBytes).buffer;
        builtFiles.push(
          new File([pdfBuffer], att.fileName, {
            type: "application/pdf",
          })
        );
      }

      const shareResult = await executeFreeWhatsAppShare({
        files: builtFiles,
        normalizedPhone: normalizedPhoneResult.normalized,
        message: cleanMessage,
        title: payload.documentLabel,
        isMobile: mobileDevice,
        preOpenedTab,
      });

      if (shareResult.status === "cancelled") {
        return;
      }

      if (user?.id && agencyId) {
        void logWhatsAppShareAudit(supabase, {
          agencyId,
          sharedBy: user.id,
          documentType: payload.documentType,
          documentNumber: payload.documentNumber || payload.documentLabel,
          recipientPhone: normalizedPhoneResult.display || normalizedPhoneResult.normalized,
          attachmentNames: builtFiles.map((f) => f.name),
          passwordProtected: protectWithPassword,
          shareMethod: shareResult.method,
        }).then((logged) => {
          if (logged) {
            queryClient.invalidateQueries({ queryKey: ["whatsapp-share-logs"] });
          }
        });
      }

      if (shareResult.status === "shared") {
        toast.success(`${payload.documentLabel} ready in WhatsApp`);
        payload.onSharedSuccess?.();
        setPdfPassword("");
        onClose();
        return;
      }

      // Desktop fallback: PDFs downloaded & WhatsApp Web opened in a new tab
      setDesktopResult({
        waUrl: shareResult.waUrl,
        popupBlocked: shareResult.popupBlocked,
        fileNames: shareResult.fileNames,
        files: builtFiles,
      });
      setPdfPassword("");
      payload.onSharedSuccess?.();

      if (shareResult.popupBlocked) {
        toast.warning("PDF downloaded. Click 'Open WhatsApp' to open the chat.");
      } else {
        toast.success("PDF downloaded, WhatsApp opened");
      }
    } catch (err) {
      if (preOpenedTab && !preOpenedTab.closed) {
        try {
          preOpenedTab.close();
        } catch {
          // ignore close errors
        }
      }
      const friendly = toFriendlyMessage(
        err,
        "Could not prepare the PDF for WhatsApp. Please try again."
      );
      setFormError(friendly);
      toast.error(friendly);
    } finally {
      setSending(false);
    }
  };

  useFormKeyboardNav({
    containerRef: dialogContainerRef,
    enabled: Boolean(payload) && !desktopResult,
    autoFocusFirst: false,
    onCancel: handleClose,
    onSave: () => {
      void handleSend();
    },
  });

  return (
    <Dialog open={Boolean(payload)} onOpenChange={(open) => !open && handleClose()}>
      <DialogContent
        ref={dialogContainerRef}
        className="w-[95vw] max-w-md h-auto max-h-[90vh] overflow-y-auto rounded-xl"
      >
        {payload && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-base">
                <MessageCircle className="w-4 h-4 text-emerald-600" />
                <span>Send via WhatsApp</span>
              </DialogTitle>
              <DialogDescription className="text-xs">
                {payload.documentLabel}
              </DialogDescription>
            </DialogHeader>

            {desktopResult ? (
              <div className="space-y-4 py-1 text-xs">
                <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 space-y-2">
                  <p className="font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5 text-sm">
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                    <span>PDF downloaded</span>
                  </p>
                  <p className="text-emerald-900/90 dark:text-emerald-200/90 leading-relaxed font-medium">
                    PDF downloaded. In WhatsApp Web, drag the file into the chat or click the attach (paperclip) button, then press Send.
                  </p>
                  <div className="pt-1 space-y-1">
                    {desktopResult.fileNames.map((fname) => (
                      <div
                        key={fname}
                        className="font-mono text-[11px] inline-flex items-center gap-1.5 text-emerald-800 dark:text-emerald-300 bg-white/80 dark:bg-slate-900/60 px-2 py-1 rounded border border-emerald-200/70 dark:border-emerald-800 mr-1.5"
                      >
                        <Paperclip className="w-3 h-3 shrink-0" />
                        <span>{fname}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {desktopResult.popupBlocked && (
                  <div className="p-3 rounded-lg border border-amber-300 bg-amber-50/80 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      Your browser blocked opening WhatsApp automatically. Click <strong>Open WhatsApp</strong> below to open the chat in a new tab.
                    </span>
                  </div>
                )}

                <DialogFooter className="flex-col-reverse sm:flex-row gap-2 pt-2 border-t">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => triggerBrowserFileDownloads(desktopResult.files, document, 400)}
                    className="gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download again</span>
                  </Button>

                  <Button
                    type="button"
                    size="sm"
                    asChild
                    className="gap-1.5 font-semibold bg-emerald-600 hover:bg-emerald-700 text-white"
                  >
                    <a
                      href={desktopResult.waUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>
                        {desktopResult.popupBlocked ? "Open WhatsApp" : "Open WhatsApp again"}
                      </span>
                    </a>
                  </Button>

                  <Button type="button" variant="secondary" size="sm" onClick={handleClose}>
                    Done
                  </Button>
                </DialogFooter>
              </div>
            ) : (
              <form onSubmit={handleSend} className="space-y-3 text-xs pt-1">
                {/* 1. Attachments */}
                <div className="p-2.5 rounded-lg bg-muted/40 border space-y-2">
                  <span className="block text-muted-foreground font-medium">
                    {attachments.length > 1 ? "Select PDFs to attach" : "Attached PDF"}
                  </span>
                  <div className="space-y-1.5">
                    {attachments.map((att) => (
                      <label
                        key={att.key}
                        className="flex items-start sm:items-center gap-2 cursor-pointer select-none"
                      >
                        <Checkbox
                          checked={Boolean(checkedMap[att.key])}
                          onCheckedChange={(v) =>
                            setCheckedMap((prev) => ({ ...prev, [att.key]: v === true }))
                          }
                          disabled={sending}
                          className="mt-0.5 sm:mt-0 shrink-0"
                        />
                        <span className="leading-snug break-all sm:break-normal">
                          <span className="font-medium text-foreground">{att.label}</span>{" "}
                          <span className="font-mono text-[11px] text-muted-foreground inline-flex items-center gap-1">
                            <Paperclip className="w-3 h-3 shrink-0" />
                            {att.fileName}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                  {nothingSelected && (
                    <p className="text-[11px] font-medium text-destructive">
                      {templates.ui.selectAtLeastOnePdf}
                    </p>
                  )}
                </div>

                {/* First-screen how-it-works box (device-specific) */}
                <div className="p-2.5 rounded-lg border border-teal-200/80 dark:border-teal-800/70 bg-teal-50/70 dark:bg-teal-950/30 text-teal-900 dark:text-teal-100 text-[11px] leading-snug flex items-start gap-2">
                  <Info className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p>
                      {isMobileDevice
                        ? templates.ui.howItWorksMobile
                        : templates.ui.howItWorksDesktop}
                    </p>
                    {!isMobileDevice && (
                      <p className="text-teal-800/90 dark:text-teal-200/90">
                        {templates.ui.howItWorksDesktopTip}
                      </p>
                    )}
                  </div>
                </div>

                {/* 2. Phone number */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="doc-whatsapp-phone" className="text-xs font-semibold">
                      WhatsApp Phone Number *
                    </Label>
                    {phoneCheck?.valid && phoneCheck.display && (
                      <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                        {phoneCheck.display}
                      </span>
                    )}
                  </div>
                  <Input
                    id="doc-whatsapp-phone"
                    name="whatsappPhone"
                    type="tel"
                    placeholder="0300-1234567 or +92 300 1234567"
                    value={phoneInput}
                    onChange={(e) => {
                      setPhoneInput(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    className="h-9 text-xs font-mono"
                    autoFocus={!phoneInput}
                    disabled={sending}
                  />
                  {phoneCheck && !phoneCheck.valid && (
                    <p className="text-[11px] text-destructive font-medium">
                      {phoneCheck.error}
                    </p>
                  )}
                </div>

                {/* 3. Message */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="doc-whatsapp-message" className="text-xs font-semibold">
                      Message
                    </Label>
                    {isMessageManuallyEdited && (
                      <button
                        type="button"
                        data-nav-skip="true"
                        onClick={() => {
                          setIsMessageManuallyEdited(false);
                          setMessage(generatedMessage);
                        }}
                        className="text-[11px] font-medium text-teal-600 hover:text-teal-700 hover:underline cursor-pointer"
                      >
                        {templates.ui.resetMessage}
                      </button>
                    )}
                  </div>
                  <Textarea
                    id="doc-whatsapp-message"
                    name="whatsappMessage"
                    rows={4}
                    value={message}
                    onChange={(e) => {
                      setMessage(e.target.value);
                      setIsMessageManuallyEdited(true);
                    }}
                    className="text-xs leading-relaxed resize-y"
                    disabled={sending}
                  />
                </div>

                {/* 4. Optional AES-256 Password Protection */}
                <div className="p-2.5 rounded-lg border bg-muted/20 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="doc-whatsapp-password-toggle"
                      className="flex items-center gap-1.5 cursor-pointer select-none font-medium text-foreground"
                    >
                      <Lock className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                      <span>Protect PDF with a password</span>
                    </label>
                    <Switch
                      id="doc-whatsapp-password-toggle"
                      checked={protectWithPassword}
                      onCheckedChange={(checked) => {
                        setProtectWithPassword(checked);
                        if (!checked) setPdfPassword("");
                        if (formError) setFormError(null);
                      }}
                      disabled={sending}
                    />
                  </div>

                  {protectWithPassword && (
                    <div className="space-y-1.5 pt-1">
                      <div className="relative">
                        <Input
                          id="doc-whatsapp-password"
                          name="pdfPassword"
                          type={showPassword ? "text" : "password"}
                          autoComplete="new-password"
                          placeholder="Enter password (min 4 characters)"
                          value={pdfPassword}
                          onChange={(e) => {
                            setPdfPassword(e.target.value);
                            if (formError) setFormError(null);
                          }}
                          className="h-8 pr-8 text-xs font-mono"
                          disabled={sending}
                        />
                        <button
                          type="button"
                          data-nav-skip="true"
                          onClick={() => setShowPassword((prev) => !prev)}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                          aria-label={showPassword ? "Hide password" : "Show password"}
                        >
                          {showPassword ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                      <p className="text-[11px] text-muted-foreground leading-snug">
                        AES-256 encryption runs locally in your browser. Share this password separately — it is never saved or logged.
                      </p>
                    </div>
                  )}
                </div>

                {formError && (
                  <div className="p-2.5 rounded-lg border border-destructive/40 bg-destructive/10 text-destructive text-[11px] font-medium flex items-start gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{formError}</span>
                  </div>
                )}

                <DialogFooter className="flex-col-reverse sm:flex-row gap-2 pt-2 border-t">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={sending}
                    onClick={handleClose}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    data-save-button="true"
                    disabled={sending || nothingSelected}
                    className="gap-1.5 font-semibold bg-emerald-600 hover:bg-emerald-700 text-white"
                  >
                    {sending ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Preparing PDF...</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-3.5 h-3.5" />
                        <span>Send via WhatsApp</span>
                      </>
                    )}
                  </Button>
                </DialogFooter>
              </form>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};

