import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Bell, Info } from "lucide-react";
import { toast } from "sonner";
import { useCurrentAgencyId } from "@/hooks/useCurrentAgencyId";
import {
  markNotificationPromptShown,
  requestPushNotificationAccess,
  syncPushEnabledToPreferences,
} from "@/lib/pushNotifications";

interface NotificationPermissionModalProps {
  open: boolean;
  userId: string;
  onClose: () => void;
}

export const NotificationPermissionModal = ({
  open,
  userId,
  onClose,
}: NotificationPermissionModalProps) => {
  const queryClient = useQueryClient();
  const { data: agencyId } = useCurrentAgencyId();
  const [submitting, setSubmitting] = useState(false);
  const [guidanceMessage, setGuidanceMessage] = useState<string | null>(null);

  const handleMaybeLater = async () => {
    await markNotificationPromptShown(userId);
    setGuidanceMessage(null);
    onClose();
  };

  const handleEnable = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const result = await requestPushNotificationAccess(async () => {
        await syncPushEnabledToPreferences(agencyId, queryClient);
      });

      await markNotificationPromptShown(userId);

      if (result.granted) {
        toast.success(result.message);
        setGuidanceMessage(null);
        onClose();
        return;
      }

      if (
        result.state === "ios_install_required" ||
        result.state === "unsupported" ||
        result.state === "blocked"
      ) {
        setGuidanceMessage(result.message);
        return;
      }

      setGuidanceMessage(null);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !submitting) {
          void handleMaybeLater();
        }
      }}
    >
      <DialogContent className="w-[calc(100vw-2rem)] max-w-md rounded-2xl p-6">
        <DialogHeader className="items-center text-center space-y-3">
          <div className="w-14 h-14 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center">
            <Bell className="w-7 h-7 text-primary" />
          </div>
          <DialogTitle className="text-xl font-bold text-foreground">
            Stay on top of your agency
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground leading-relaxed">
            Alerts appear in-app while TAMS Pro is open for payment dues, upcoming departures, quotation follow-ups, and vendor dues. Saving browser permission prepares your device for future updates.
          </DialogDescription>
        </DialogHeader>

        {guidanceMessage ? (
          <div className="rounded-xl border border-primary/20 bg-primary/5 p-3.5 text-xs sm:text-sm text-foreground flex items-start gap-2.5">
            <Info className="w-4 h-4 text-primary shrink-0 mt-0.5" />
            <p className="leading-relaxed">{guidanceMessage}</p>
          </div>
        ) : null}

        <DialogFooter className="flex flex-col-reverse sm:flex-row sm:justify-center gap-2 pt-2">
          {guidanceMessage ? (
            <Button
              type="button"
              onClick={() => {
                setGuidanceMessage(null);
                onClose();
              }}
              className="w-full sm:w-auto min-w-[140px]"
            >
              Got it
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={handleMaybeLater}
                disabled={submitting}
                className="w-full sm:w-auto"
              >
                Maybe Later
              </Button>
              <Button
                type="button"
                onClick={handleEnable}
                disabled={submitting}
                className="w-full sm:w-auto"
              >
                {submitting ? "Enabling..." : "Enable Notifications"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

