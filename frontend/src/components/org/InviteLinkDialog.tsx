import { useState } from 'react';
import { Check, Copy, KeyRound } from 'lucide-react';
import { Button, Modal } from '@/components/ui';

export interface InviteLink {
  name: string;
  url: string;
}

/**
 * Shows newly created sign-in links once. No email provider is configured yet, so the admin
 * shares the link themselves. Nothing here claims an email was sent.
 */
export function InviteLinkDialog({ links, onClose }: { links: InviteLink[]; onClose: () => void }) {
  const [copied, setCopied] = useState<number | null>(null);
  const copy = async (i: number, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(i);
      setTimeout(() => setCopied((c) => (c === i ? null : c)), 2000);
    } catch {
      /* clipboard blocked: the link is selectable in the field */
    }
  };
  return (
    <Modal
      open={links.length > 0}
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      icon={
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-info-soft text-info-ink">
          <KeyRound className="h-4 w-4" />
        </span>
      }
      title={links.length === 1 ? 'Share the sign-in link' : `Share ${links.length} sign-in links`}
      description="Each link lets the person set their own password. It works once and expires in 7 days. Email delivery isn't configured, so send it yourself through a channel you trust. It won't be shown again."
      footer={<Button onClick={onClose}>Done</Button>}
    >
      <ul className="flex flex-col gap-3">
        {links.map((l, i) => (
          <li key={l.url}>
            <p className="mb-1 text-sm font-medium">{l.name}</p>
            <div className="flex gap-2">
              <input
                readOnly
                value={l.url}
                aria-label={`Sign-in link for ${l.name}`}
                onFocus={(e) => e.currentTarget.select()}
                className="h-9 min-w-0 flex-1 rounded-md border border-line-input bg-gray-50 px-3 font-mono text-xs text-ink"
              />
              <Button variant="outline" size="md" leftIcon={copied === i ? <Check /> : <Copy />} onClick={() => copy(i, l.url)}>
                {copied === i ? 'Copied' : 'Copy'}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
