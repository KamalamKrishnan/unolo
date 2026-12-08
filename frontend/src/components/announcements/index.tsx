import { useState } from 'react';
import { Megaphone } from 'lucide-react';
import { Button, Modal, useToast } from '@/components/ui';
import { ApiError } from '@/services/api';
import { useDismissAnnouncement, useLiveAnnouncements } from '@/services/announcements';

const SESSION_KEY = 'fo.announcements.closed';

function readClosed(): string[] {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
}

/**
 * System announcement modal (Settings → Announcements). Shows the newest live announcement the user
 * hasn't dismissed. "Close" hides it for this browser session; "Don't show again" hides it for good.
 */
export function AnnouncementModal() {
  const toast = useToast();
  const q = useLiveAnnouncements();
  const dismiss = useDismissAnnouncement();
  const [closed, setClosed] = useState<string[]>(readClosed);
  const current = (q.data ?? []).find((a) => !closed.includes(a.id));

  const close = () => {
    if (!current) return;
    const next = [...closed, current.id];
    setClosed(next);
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(next));
    } catch {
      /* storage unavailable: hidden until reload */
    }
  };
  const never = async () => {
    if (!current) return;
    try {
      await dismiss.mutateAsync(current.id);
      close();
    } catch (e) {
      toast.error('Couldn’t save that', e instanceof ApiError ? e.message : undefined);
    }
  };

  if (!current) return null;
  return (
    <Modal
      open
      onOpenChange={(o) => !o && close()}
      icon={<Megaphone />}
      title={current.title}
      description={new Date(current.startsAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}
      dismissible={!dismiss.isPending}
      footer={
        <>
          <Button variant="outline" onClick={() => void never()} loading={dismiss.isPending}>
            Don’t show again
          </Button>
          <Button onClick={close} disabled={dismiss.isPending}>
            Close
          </Button>
        </>
      }
    >
      <p className="whitespace-pre-wrap text-sm text-ink">{current.body}</p>
    </Modal>
  );
}
