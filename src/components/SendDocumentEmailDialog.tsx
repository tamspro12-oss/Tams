import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Mail, Send, Loader2, AlertCircle, Settings, Paperclip } from "lucide-react";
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
import { useAgency } from "@/hooks/useAgency";
import {
  CONNECT_GMAIL_PROMPT,
  fetchAgencyGmailStatus,
  sendEmail,
} from "@/lib/emailService";
import { toFriendlyMessage } from "@/lib/friendlyError";
import {
  buildSelectedEmailAttachments,
  type ExtraEmailAttachmentSpec,
} from "@/lib/invoiceEmailAttachments";

export interface DocumentEmailPayload {
  documentLabel: string; // e.g. "Invoice INV-2026-0001"
  emailType: "invoice" | "booking" | "voucher" | "quotation";
  defaultRecipientEmail?: string | null;
  recipientName?: string | null;
  clientId?: string | null;
  subject: string;
  attachmentFileName: string;
  buildPdfAndBody: (
    agencyName: string,
    options?: { includePrimaryPdf?: boolean }
  ) => Promise<{
    pdfBase64: string;
    htmlBody: string;
  }>;
  onSentSuccess?: () => void;
  /** Optional label for the primary attachment checkbox (only shown when extraAttachments is provided). */
  primaryAttachmentLabel?: string;
  /** Optional additional PDF attachments, each selectable with a checkbox. */
  extraAttachments?: ExtraEmailAttachmentSpec[];
}

interface SendDocumentEmailDialogProps {
  payload: DocumentEmailPayload | null;
  onClose: () => void;
}

export const SendDocumentEmailDialog: React.FC<SendDocumentEmailDialogProps> = ({
  payload,
  onClose,
}) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: agency } = useAgency();

  const { data: gmailStatus, isLoading: checkingGmail } = useQuery({
    queryKey: ["agency-gmail-status", agency?.id ?? "anonymous"],
    queryFn: fetchAgencyGmailStatus,
    enabled: Boolean(payload && agency?.id),
    staleTime: 30 * 1000,
  });

  const [recipientEmail, setRecipientEmail] = useState("");
  const [subject, setSubject] = useState("");
  const [sending, setSending] = useState(false);
  const [includePrimary, setIncludePrimary] = useState(true);
  const [extraChecked, setExtraChecked] = useState<Record<string, boolean>>({});

  const agencyName = (agency?.name || "Travel Agency").trim();
  const hasExtras = Boolean(payload?.extraAttachments && payload.extraAttachments.length > 0);
  const selectedExtras = (payload?.extraAttachments || []).filter((a) => extraChecked[a.key]);
  const nothingSelected = hasExtras && !includePrimary && selectedExtras.length === 0;

  useEffect(() => {
    if (payload) {
      setRecipientEmail((payload.defaultRecipientEmail || "").trim());
      setSubject(payload.subject);
      setIncludePrimary(true);
      const initial: Record<string, boolean> = {};
      (payload.extraAttachments || []).forEach((a) => {
        initial[a.key] = a.defaultChecked !== false;
      });
      setExtraChecked(initial);
    }
  }, [payload]);

  const isConnected = Boolean(gmailStatus?.connected && gmailStatus?.gmailAddress);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payload || sending) return;

    if (!isConnected || !gmailStatus?.gmailAddress) {
      toast.error(CONNECT_GMAIL_PROMPT);
      return;
    }

    const cleanTo = recipientEmail.trim();
    if (!cleanTo || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanTo)) {
      toast.error("Please enter a valid recipient email address.");
      return;
    }

    if (nothingSelected) {
      toast.error("Select at least one attachment");
      return;
    }

    setSending(true);
    try {
      const built = await buildSelectedEmailAttachments({
        agencyName,
        hasExtras,
        includePrimary,
        primaryFileName: payload.attachmentFileName,
        extraAttachments: payload.extraAttachments,
        extraChecked,
        buildPdfAndBody: payload.buildPdfAndBody,
      });

      if (built.error) {
        toast.error(built.error);
        setSending(false);
        return;
      }

      const { attachments, htmlBody } = built;

      const result = await sendEmail(
        {
          email: gmailStatus.gmailAddress,
          agencyName,
        },
        {
          to: cleanTo,
          subject: subject.trim() || payload.subject,
          body: htmlBody,
          attachments,
          emailType: payload.emailType,
          clientId: payload.clientId || undefined,
        }
      );

      if (!result.success) {
        toast.error(result.message || CONNECT_GMAIL_PROMPT);
        return;
      }

      toast.success(`${payload.documentLabel} sent to ${cleanTo}`);
      queryClient.invalidateQueries({ queryKey: ["email-logs"] });
      payload.onSentSuccess?.();
      onClose();
    } catch (err) {
      toast.error(toFriendlyMessage(err, "Could not send email right now."));
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={Boolean(payload)} onOpenChange={(open) => !open && !sending && onClose()}>
      <DialogContent className="w-[95vw] max-w-md h-auto max-h-[90vh] overflow-y-auto rounded-xl">
        {payload && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-base">
                <Mail className="w-4 h-4 text-primary" />
                <span>Send by Email</span>
              </DialogTitle>
              <DialogDescription className="text-xs">
                {payload.documentLabel}
              </DialogDescription>
            </DialogHeader>

            {checkingGmail ? (
              <div className="py-8 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Checking your agency Gmail connection...</span>
              </div>
            ) : !isConnected ? (
              <div className="space-y-4 py-2">
                <div className="p-4 rounded-xl border border-amber-300/80 bg-amber-50/80 dark:bg-amber-950/30 space-y-2 text-xs">
                  <p className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5 text-sm">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{CONNECT_GMAIL_PROMPT}</span>
                  </p>
                  <p className="text-amber-800 dark:text-amber-300 leading-relaxed">
                    To send invoices, vouchers, quotations, and booking confirmations under <strong>{agencyName}</strong>, connect your agency&apos;s own Gmail address and 16-character App Password in Settings.
                  </p>
                </div>

                <DialogFooter className="flex-col-reverse sm:flex-row gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={onClose}>
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      onClose();
                      navigate("/app/settings?tab=email");
                    }}
                    className="gap-1.5 font-semibold"
                  >
                    <Settings className="w-3.5 h-3.5" />
                    <span>Connect your Gmail in Settings</span>
                  </Button>
                </DialogFooter>
              </div>
            ) : (
              <form onSubmit={handleSend} className="space-y-3.5 text-xs pt-1">
                <div className="p-2.5 rounded-lg bg-muted/40 border space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Sender:</span>
                    <span className="font-semibold text-foreground truncate">
                      {agencyName} &lt;{gmailStatus?.gmailAddress}&gt;
                    </span>
                  </div>
                  {hasExtras ? (
                    <div className="space-y-2 pt-2 mt-1.5 border-t border-border/60">
                      <span className="block text-muted-foreground font-medium">
                        Attachments
                      </span>
                      <div className="space-y-1.5">
                        <label className="flex items-start sm:items-center gap-2 cursor-pointer select-none">
                          <Checkbox
                            checked={includePrimary}
                            onCheckedChange={(v) => setIncludePrimary(v === true)}
                            disabled={sending}
                            className="mt-0.5 sm:mt-0 shrink-0"
                          />
                          <span className="leading-snug break-all sm:break-normal">
                            <span className="font-medium text-foreground">
                              {payload.primaryAttachmentLabel || payload.documentLabel}
                            </span>{" "}
                            <span className="font-mono text-[11px] text-muted-foreground">
                              ({payload.attachmentFileName})
                            </span>
                          </span>
                        </label>
                        {(payload.extraAttachments || []).map((a) => (
                          <label
                            key={a.key}
                            className="flex items-start sm:items-center gap-2 cursor-pointer select-none"
                          >
                            <Checkbox
                              checked={Boolean(extraChecked[a.key])}
                              onCheckedChange={(v) =>
                                setExtraChecked((prev) => ({ ...prev, [a.key]: v === true }))
                              }
                              disabled={sending}
                              className="mt-0.5 sm:mt-0 shrink-0"
                            />
                            <span className="leading-snug break-all sm:break-normal">
                              <span className="font-medium text-foreground">{a.label}</span>{" "}
                              <span className="font-mono text-[11px] text-muted-foreground">
                                ({a.fileName})
                              </span>
                            </span>
                          </label>
                        ))}
                      </div>
                      {nothingSelected && (
                        <p className="text-[11px] font-medium text-destructive">
                          Select at least one attachment
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">Attached PDF:</span>
                      <span className="font-mono text-[11px] inline-flex items-center gap-1 text-primary font-medium truncate">
                        <Paperclip className="w-3 h-3 shrink-0" />
                        {payload.attachmentFileName}
                      </span>
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="doc-email-to" className="text-xs font-semibold">
                    Recipient Email *
                  </Label>
                  <Input
                    id="doc-email-to"
                    name="recipientEmail"
                    type="email"
                    placeholder="client@example.com"
                    value={recipientEmail}
                    onChange={(e) => setRecipientEmail(e.target.value)}
                    className="h-9 text-xs"
                    required
                    autoFocus={!recipientEmail}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="doc-email-subject" className="text-xs font-semibold">
                    Subject *
                  </Label>
                  <Input
                    id="doc-email-subject"
                    name="subject"
                    type="text"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    className="h-9 text-xs"
                    required
                  />
                </div>

                <DialogFooter className="flex-col-reverse sm:flex-row gap-2 pt-2 border-t">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={sending}
                    onClick={onClose}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={sending || !recipientEmail.trim() || nothingSelected}
                    className="gap-1.5 font-semibold"
                  >
                    {sending ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Sending PDF...</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-3.5 h-3.5" />
                        <span>Send by Email</span>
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

