import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { usePolicyAcknowledgment } from "@/hooks/usePolicyAcknowledgment";
import { PolicyAcknowledgmentModal } from "@/components/PolicyAcknowledgmentModal";
import { NotificationPermissionModal } from "@/components/NotificationPermissionModal";
import {
  getAsyncPushStatus,
  hasSeenNotificationPrompt,
  markNotificationPromptShown,
} from "@/lib/pushNotifications";
import Dashboard from "./Dashboard";

const Index = () => {
  const { user } = useAuth();
  const {
    acknowledgment,
    needsAcknowledgment,
    loading: policyLoading,
    saveAcknowledgment,
  } = usePolicyAcknowledgment();
  const [showNotificationPrompt, setShowNotificationPrompt] = useState(false);
  const promptTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (promptTimerRef.current !== null) {
        window.clearTimeout(promptTimerRef.current);
      }
    };
  }, []);

  const handleAcknowledge = async () => {
    const isFirstTimePolicyAccept = !acknowledgment;
    const success = await saveAcknowledgment();

    if (success && isFirstTimePolicyAccept && user?.id) {
      const [alreadyShown, status] = await Promise.all([
        hasSeenNotificationPrompt(user.id),
        getAsyncPushStatus(),
      ]);

      if (status.state === "enabled") {
        void markNotificationPromptShown(user.id);
      } else if (!alreadyShown) {
        promptTimerRef.current = window.setTimeout(() => {
          setShowNotificationPrompt(true);
        }, 180);
      }
    }

    return success;
  };

  return (
    <>
      <PolicyAcknowledgmentModal
        open={!policyLoading && needsAcknowledgment}
        onAcknowledge={handleAcknowledge}
      />
      {user?.id ? (
        <NotificationPermissionModal
          open={showNotificationPrompt}
          userId={user.id}
          onClose={() => setShowNotificationPrompt(false)}
        />
      ) : null}
      <Dashboard />
    </>
  );
};

export default Index;
