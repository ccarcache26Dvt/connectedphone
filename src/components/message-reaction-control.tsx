import { useState } from "react";
import { SmilePlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { REACTIONS } from "@/lib/social-features";
import type { MessageReaction } from "@/lib/chat-data";

type ReactionId = (typeof REACTIONS)[number]["id"];

export function MessageReactionControl({
  me,
  reactions,
  disabled,
  onReact,
}: {
  me: string;
  reactions: MessageReaction[];
  disabled: boolean;
  onReact: (reaction: ReactionId) => void;
}) {
  const [open, setOpen] = useState(false);
  const mine = reactions.find((row) => row.user_id === me)?.reaction;
  return (
    <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0 opacity-70 hover:opacity-100" disabled={disabled} aria-label="Reaccionar al mensaje" title="Reaccionar al mensaje">
            <SmilePlus className="h-3.5 w-3.5" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto p-2">
          <div className="grid grid-cols-4 gap-1" role="group" aria-label="Reacciones del mensaje">
            {REACTIONS.map((reaction) => (
              <Button key={reaction.id} type="button" variant={mine === reaction.id ? "secondary" : "ghost"} size="icon" aria-label={reaction.label} aria-pressed={mine === reaction.id} title={reaction.label} onClick={() => { onReact(reaction.id); setOpen(false); }}>
                <span className="text-xl">{reaction.emoji}</span>
              </Button>
            ))}
          </div>
        </PopoverContent>
      </Popover>
      {REACTIONS.map((reaction) => {
        const count = reactions.filter((row) => row.reaction === reaction.id).length;
        if (!count) return null;
        return (
          <Button key={reaction.id} type="button" variant={mine === reaction.id ? "secondary" : "outline"} size="sm" className="h-6 min-w-0 gap-1 rounded-full px-2 text-xs" disabled={disabled} aria-label={`${reaction.label}: ${count}`} title={`${reaction.label} · cambiar o quitar mi reacción`} onClick={() => onReact(reaction.id)}>
            <span>{reaction.emoji}</span><span>{count}</span>
          </Button>
        );
      })}
    </div>
  );
}
